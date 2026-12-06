import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { NavBar, Segmented } from 'antd-mobile'
import { FileWrongOutline, SearchOutline } from 'antd-mobile-icons'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { db } from '../db/db'
import { adjustMistakeCount } from '../db/repos'
import { listKnowledgePoints, listMistakePoints } from '../db/queries'
import { mistakeSummary } from './mistakes/summary'
import EmptyState from '../components/EmptyState'

type SortMode = 'errors' | 'recent'

export default function MistakesPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const filterKpId = searchParams.get('kp') ?? undefined

  const [sortMode, setSortMode] = useState<SortMode>('errors')
  const [tagFilter, setTagFilter] = useState<string | null>(null)

  const mistakes = useLiveQuery(
    () => listMistakePoints(db, filterKpId ? { kpId: filterKpId } : {}),
    [filterKpId],
  )
  const kps = useLiveQuery(() => listKnowledgePoints(db), [])
  const kpNameById = useMemo(() => new Map((kps ?? []).map((kp) => [kp.id, kp.name])), [kps])

  // 标签池：当前列表（含 kp 预筛选）内标签去重，保持首现顺序
  const allTags = useMemo(() => {
    const seen = new Set<string>()
    for (const m of mistakes ?? []) for (const t of m.tags) seen.add(t)
    return [...seen]
  }, [mistakes])

  // updatedAt 为 ISO8601 UTC 字符串，字典序即时间序
  const sorted = useMemo(() => {
    const list = [...(mistakes ?? [])]
    if (sortMode === 'errors') {
      list.sort(
        (a, b) => b.errorCount - a.errorCount || b.updatedAt.localeCompare(a.updatedAt),
      )
    } else {
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    }
    return list
  }, [mistakes, sortMode])

  const visible = tagFilter ? sorted.filter((m) => m.tags.includes(tagFilter)) : sorted

  return (
    <div>
      <NavBar back={null}>易错点</NavBar>

      {filterKpId && (
        <div className="mx-3 mt-2 flex items-center justify-between border border-neutral-100 px-3 py-2 text-xs">
          <span className="truncate text-neutral-600">
            关联知识点：{kpNameById.get(filterKpId) ?? '未知知识点'}
          </span>
          <button
            type="button"
            className="shrink-0 pl-2 text-sm font-medium"
            style={{ color: 'var(--adm-color-primary)' }}
            onClick={() => {
              searchParams.delete('kp')
              setSearchParams(searchParams)
            }}
          >
            清除筛选
          </button>
        </div>
      )}

      <div className="px-3 pt-3">
        <Segmented
          value={sortMode}
          onChange={(v) => setSortMode(v as SortMode)}
          options={[
            { label: '按错误次数', value: 'errors' },
            { label: '按最近更新', value: 'recent' },
          ]}
        />
      </div>

      {allTags.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto px-3 pb-1">
          <TagChip label="全部" active={tagFilter === null} onClick={() => setTagFilter(null)} />
          {allTags.map((tag) => (
            <TagChip
              key={tag}
              label={tag}
              active={tagFilter === tag}
              onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
            />
          ))}
        </div>
      )}

      {mistakes !== undefined && mistakes.length === 0 && (
        <EmptyState
          icon={<FileWrongOutline />}
          title={filterKpId ? '该知识点暂无易错点' : '暂无易错点'}
          hint="点右下角 + 新建"
        />
      )}
      {mistakes !== undefined && mistakes.length > 0 && visible.length === 0 && (
        <EmptyState icon={<SearchOutline />} title={`没有匹配「${tagFilter}」标签的易错点`} />
      )}

      <div className="space-y-2 p-3">
        {visible.map((m, i) => {
          const kpName = m.kpId ? kpNameById.get(m.kpId) : undefined
          return (
            <div
              key={m.id}
              className="anim-rise flex cursor-pointer items-stretch gap-2 border border-neutral-100 bg-white p-3 transition-colors hover:border-neutral-200"
              style={{ animationDelay: `${i < 8 ? i * 40 : 0}ms` }}
              onClick={() => navigate(`/mistakes/${m.id}`)}
            >
              <div className="min-w-0 flex-1">
                {/* 内容标题居首（更大字号），计数与标签降为下方元信息行 */}
                <p className="line-clamp-2 whitespace-pre-line break-words text-[15px] font-medium text-neutral-900">
                  {mistakeSummary(m.contentMd) || '（空内容）'}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  {/* key=次数：计数变化时重挂载，脉冲一次作为操作反馈 */}
                  <span
                    key={m.errorCount}
                    className="anim-pulse-once rh-count-badge h-7 min-w-7 px-2 text-sm"
                  >
                    {m.errorCount}
                  </span>
                  {m.tags.slice(0, 3).map((tag) => (
                    <span
                      key={tag}
                      className="shrink-0 border border-neutral-200 px-1.5 py-0.5 text-xs text-neutral-500"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                {kpName && (
                  <div className="mt-1 truncate text-xs text-neutral-400">
                    关联知识点：{kpName}
                  </div>
                )}
              </div>

              {/* ± 计数区：阻止冒泡，避免触发进详情。参考站语言：＋实心墨块、−线框，均直角 */}
              <div
                className="flex shrink-0 flex-col justify-center gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  aria-label="错误次数加一"
                  className="tap-scale flex h-11 w-11 items-center justify-center bg-[color:var(--rh-solid)] text-xl text-[color:var(--rh-solid-ink)]"
                  onClick={() => adjustMistakeCount(db, m.id, 1)}
                >
                  +
                </button>
                <button
                  type="button"
                  aria-label="错误次数减一"
                  disabled={m.errorCount === 0}
                  className={
                    'tap-scale flex h-11 w-11 items-center justify-center border bg-transparent text-xl ' +
                    (m.errorCount === 0
                      ? 'border-neutral-200 text-neutral-300'
                      : 'border-neutral-300 text-neutral-600')
                  }
                  onClick={() => adjustMistakeCount(db, m.id, -1)}
                >
                  −
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* 新建易错点浮动按钮（位于 TabBar 上方）：参考站方形墨块，直角无阴影 */}
      <button
        type="button"
        className="app-fab tap-scale flex h-12 w-12 items-center justify-center bg-[color:var(--rh-solid)] text-2xl text-[color:var(--rh-solid-ink)]"
        onClick={() => navigate('/mistakes/new')}
        aria-label="新建易错点"
      >
        +
      </button>
    </div>
  )
}

function TagChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        'shrink-0 whitespace-nowrap border px-3 py-1 text-xs ' +
        (active
          ? 'border-transparent bg-[color:var(--adm-color-text)] text-[color:var(--adm-color-background-body)]'
          : 'border-neutral-200 bg-white text-neutral-600')
      }
    >
      {label}
    </button>
  )
}
