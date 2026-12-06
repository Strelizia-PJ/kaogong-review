import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Button, Dialog, NavBar, Segmented, Tag, Toast } from 'antd-mobile'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '../../db/db'
import { getKnowledgePoint, listMistakePoints, listSubjects } from '../../db/queries'
import {
  adjustMistakeCount,
  resetKnowledgePointProgress,
  setKnowledgePointSuspended,
  softDeleteKnowledgePoint,
} from '../../db/repos'
import MarkdownView from '../../components/MarkdownView'
import ClozeView from '../../components/ClozeView'
import { goBackOr } from '../../utils/back'
import { hasCloze, stripCloze } from '../../utils/cloze'
import { mistakeSummary } from '../mistakes/summary'
import { formatDate } from './format'

export default function KnowledgePointDetailPage() {
  const { kpId = '' } = useParams()
  const navigate = useNavigate()
  // 挖空知识点的内容视图：默认全文，可切挖空自测
  const [contentMode, setContentMode] = useState<'full' | 'blanked'>('full')

  // 第三个参数作为加载中的占位，undefined 才表示确认不存在（已删除）
  const kp = useLiveQuery(() => getKnowledgePoint(db, kpId), [kpId], 'loading' as const)
  const subjects = useLiveQuery(() => listSubjects(db), [])
  const subjectName = kp && kp !== 'loading' ? subjects?.find((s) => s.id === kp.subjectId)?.name : undefined

  const confirmDelete = async () => {
    const confirmed = await Dialog.confirm({
      content: '删除后不可恢复，确定删除该知识点吗？',
    })
    if (!confirmed) return
    await softDeleteKnowledgePoint(db, kpId)
    Toast.show({ content: '已删除', icon: 'success', duration: 750 })
    goBackOr(navigate, '/library')
  }

  // 可逆操作，直接切换不确认
  const toggleSuspended = async () => {
    if (!kp || kp === 'loading') return
    const next = !kp.suspended
    await setKnowledgePointSuspended(db, kpId, next)
    Toast.show(
      next
        ? { content: '已搁置，将不再进入复习队列', icon: 'success', duration: 750 }
        : { content: '已恢复', icon: 'success', duration: 750 },
    )
  }

  const confirmReset = async () => {
    const confirmed = await Dialog.confirm({
      content: '复习进度将归零并立即重新开始，历史复习记录与统计不受影响。确定重置吗？',
    })
    if (!confirmed) return
    await resetKnowledgePointProgress(db, kpId)
    Toast.show({ content: '已重置，已回到复习队列', icon: 'success', duration: 750 })
  }

  return (
    <div className="pb-20">
      <NavBar onBack={() => goBackOr(navigate, '/library')}>知识点详情</NavBar>

      {kp === 'loading' && (
        <div className="pt-16 text-center text-sm text-neutral-400">加载中…</div>
      )}
      {kp === undefined && (
        <div className="pt-16 text-center text-sm text-neutral-400">
          知识点不存在或已删除
        </div>
      )}

      {kp && kp !== 'loading' && (
        <div className="anim-fade p-4">
          <h1 className="text-xl font-bold text-neutral-900">{kp.name}</h1>
          {subjectName && (
            <div className="mt-1 text-xs text-neutral-400">科目：{subjectName}</div>
          )}

          {kp.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {kp.tags.map((tag) => (
                <Tag key={tag} color="primary" fill="outline">
                  {tag}
                </Tag>
              ))}
            </div>
          )}

          <div className="mt-3 flex items-center gap-2 border-y border-neutral-100 px-1 py-2 text-xs text-neutral-500">
            {kp.suspended && (
              <span className="shrink-0">
                <Tag color="default" fill="outline">
                  已搁置
                </Tag>
              </span>
            )}
            <span className="min-w-0">
              下次复习 {formatDate(kp.due)} · 已复习 {kp.card.reps} 次 · 遗忘{' '}
              {kp.card.lapses} 次
            </span>
          </div>

          <MistakeSection kpId={kp.id} />

          <div className="mt-4">
            {/* 挖空知识点：默认显示全文，可切「挖空自测」回忆空位 */}
            {hasCloze(kp.contentMd) && (
              <div className="mb-2">
                <Segmented
                  value={contentMode}
                  onChange={(v) => setContentMode(v as 'full' | 'blanked')}
                  options={[
                    { label: '显示全文', value: 'full' },
                    { label: '挖空自测', value: 'blanked' },
                  ]}
                />
              </div>
            )}
            {kp.contentMd.trim() ? (
              hasCloze(kp.contentMd) && contentMode === 'blanked' ? (
                <ClozeView content={kp.contentMd} />
              ) : (
                <MarkdownView
                  content={hasCloze(kp.contentMd) ? stripCloze(kp.contentMd) : kp.contentMd}
                />
              )
            ) : (
              <div className="py-8 text-center text-sm text-neutral-400">暂无内容</div>
            )}
          </div>
        </div>
      )}

      {kp && kp !== 'loading' && (
        <div className="app-bottom-bar flex gap-3 border-t border-neutral-100 bg-white p-3">
          <Button
            block
            color="primary"
            fill="outline"
            onClick={() => navigate(`/library/kp/${kpId}/edit`)}
          >
            编辑
          </Button>
          <Button block color="default" fill="outline" onClick={toggleSuspended}>
            {kp.suspended ? '取消搁置' : '搁置'}
          </Button>
          <Button block color="default" fill="outline" onClick={confirmReset}>
            重置
          </Button>
          <Button block color="danger" fill="outline" onClick={confirmDelete}>
            删除
          </Button>
        </div>
      )}
    </div>
  )
}

/** 知识点详情页的易错点区块：每条摘要 + 计数 + 快速 +1，并提供新建 / 查看全部入口 */
function MistakeSection({ kpId }: { kpId: string }) {
  const navigate = useNavigate()
  const mistakes = useLiveQuery(() => listMistakePoints(db, { kpId }), [kpId])

  return (
    <div className="mt-4 border border-neutral-100 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-neutral-700">易错点</span>
        <button
          type="button"
          className="text-sm font-medium"
          style={{ color: 'var(--adm-color-primary)' }}
          onClick={() => navigate(`/mistakes/new?kp=${kpId}`)}
        >
          + 新建
        </button>
      </div>

      {mistakes !== undefined && mistakes.length === 0 && (
        <div className="pb-1 pt-4 text-center text-xs text-neutral-400">暂无易错点</div>
      )}

      {mistakes !== undefined && mistakes.length > 0 && (
        <>
          <div className="mt-2 space-y-2">
            {mistakes.map((m) => (
              <div key={m.id} className="flex items-start gap-2">
                <p
                  className="min-w-0 flex-1 cursor-pointer line-clamp-2 whitespace-pre-line break-words text-xs text-neutral-600"
                  onClick={() => navigate(`/mistakes/${m.id}`)}
                >
                  {mistakeSummary(m.contentMd) || '（空内容）'}
                </p>
                <span className="mt-0.5 flex shrink-0 items-center gap-1">
                  <span className="rh-count-badge h-5 min-w-5 px-1.5 text-xs">
                    {m.errorCount}
                  </span>
                  <button
                    type="button"
                    aria-label="错误次数加一"
                    className="flex h-6 w-6 items-center justify-center border bg-transparent text-sm leading-none"
                    style={{
                      color: 'var(--adm-color-primary)',
                      borderColor: 'var(--adm-color-primary)',
                    }}
                    onClick={() => adjustMistakeCount(db, m.id, 1)}
                  >
                    +
                  </button>
                </span>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="mt-3 w-full text-center text-xs text-neutral-400"
            onClick={() => navigate(`/mistakes?kp=${kpId}`)}
          >
            查看全部（{mistakes.length}）
          </button>
        </>
      )}
    </div>
  )
}
