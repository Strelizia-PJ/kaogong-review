import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Button, Tag, Toast } from 'antd-mobile'
import { useNavigate } from 'react-router-dom'
import { db } from '../db/db'
import { getDueQueue, getLaterTodayCount, getStats, listSubjects } from '../db/queries'
import { reviewKnowledgePoint } from '../db/repos'
import type { Rating } from '../fsrs/engine'
import MarkdownView from '../components/MarkdownView'
import ClozeView from '../components/ClozeView'
import { countBlanks, hasCloze, stripCloze } from '../utils/cloze'
import RatingButtons from './review/RatingButtons'

export default function ReviewPage() {
  const navigate = useNavigate()

  // 30 秒心跳推进 now：学习步骤（1 分钟/10 分钟）内到期的卡片无需手动刷新即会出现
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])

  // undefined = 首次加载中，否则 [当前到期队列, 今日稍后到期数]
  const pair = useLiveQuery(
    () => Promise.all([getDueQueue(db, now), getLaterTodayCount(db, now)]),
    [now],
  )
  const stats = useLiveQuery(() => getStats(db))
  const subjects = useLiveQuery(() => listSubjects(db))

  // 记录已翻面的卡片 id：评分后队列刷新换卡时自动回到答题态，无需手动重置布尔值
  const [revealedId, setRevealedId] = useState<string | null>(null)
  // 挖空单空自测：{ 卡片 id, 已点击空位序号 }。带 kpId 防换卡串用；评分后显式清空
  // （again 档同卡 1 分钟后重现队列，不能残留上一轮的自测词）
  const [selfTest, setSelfTest] = useState<{ kpId: string; blanks: Set<number> } | null>(null)
  const [busy, setBusy] = useState(false)

  if (pair === undefined) {
    return <div className="pt-16 text-center text-sm text-neutral-400">加载中…</div>
  }

  const [queue, laterToday] = pair
  const current = queue[0]

  // 空态一：今日还有稍后到期的卡片，等待即可（心跳触发刷新后自动进入复习态）
  if (!current && laterToday > 0) {
    return (
      <div className="anim-rise flex h-full flex-col items-center justify-center p-6 text-center">
        <h1 className="text-xl font-bold text-neutral-900">当前无到期卡片</h1>
        <p className="mt-2 text-sm text-neutral-500">
          还有 {laterToday} 条将在今天稍后到期
        </p>
        <p className="mt-1 text-xs text-neutral-400">
          页面每 30 秒自动刷新，到期后自动出现
        </p>
      </div>
    )
  }

  // 空态二：今日全部完成
  if (!current) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <h1 className="anim-pop text-xl font-bold text-neutral-900">今日复习完成 🎉</h1>
        <p className="mt-2 text-sm text-neutral-500">
          今日已复习 {stats?.reviewedToday ?? 0} 条
        </p>
        <Button className="mt-6" color="primary" fill="outline" onClick={() => navigate('/')}>
          返回今日
        </Button>
      </div>
    )
  }

  const revealed = revealedId === current.id
  const isCloze = hasCloze(current.contentMd)
  // 单空自测态（仅本卡有效）与整体核对的全部空位序号
  const selfTested = selfTest?.kpId === current.id ? selfTest.blanks : undefined
  const allBlanks = isCloze
    ? new Set(Array.from({ length: countBlanks(current.contentMd) }, (_, i) => i))
    : undefined

  const handleBlankClick = (blankIndex: number) => {
    setSelfTest((prev) => {
      if (prev?.kpId === current.id && prev.blanks.has(blankIndex)) return prev
      const blanks = prev?.kpId === current.id ? new Set(prev.blanks) : new Set<number>()
      blanks.add(blankIndex)
      return { kpId: current.id, blanks }
    })
  }

  const reviewedToday = stats?.reviewedToday ?? 0
  const totalCount = reviewedToday + queue.length
  const progress = totalCount > 0 ? reviewedToday / totalCount : 0
  const subjectName = subjects?.find((subject) => subject.id === current.subjectId)?.name

  const handleRate = async (rating: Rating) => {
    if (busy) return
    setBusy(true)
    try {
      await reviewKnowledgePoint(db, current.id, rating)
      setRevealedId(null)
      setSelfTest(null)
    } catch {
      Toast.show({ content: '评分失败，请重试', icon: 'fail' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* 顶部进度：剩余条数 + 今日进度条（参考站 .wb-rule：2px 细轨 + 墨色填充） */}
      <div className="px-4 pb-2 pt-3">
        <div className="flex items-baseline justify-between">
          <span className="text-sm font-medium text-neutral-700">剩余 {queue.length} 条</span>
          <span className="text-xs text-neutral-400">今日已复习 {reviewedToday} 条</span>
        </div>
        <div className="mt-2 h-0.5 bg-neutral-100">
          <div
            className="h-full bg-[color:var(--adm-color-text)] transition-[width] duration-500 ease-out motion-reduce:transition-none"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>

      {/* 卡片区：key=卡片 id，评分换卡时整卡重建、轻柔上浮入场（答题/评分态不重放） */}
      <div key={current.id} className="flex min-h-0 flex-1 flex-col">
        {revealed && !isCloze ? (
          /* 翻面淡入：回忆→核对的状态切换（key 保证答题态与评分态互相重建）。
             仅非挖空卡翻面显示全文；挖空卡留在下方同一 ClozeView 里原地填词（布局零跳动）。
             内容垂直居中（短卡居中、超高回退顶部滚动），m-auto 不会像 items-center 那样裁切顶部 */
          <div key="revealed" className="anim-fade flex min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <div className="m-auto w-full">
              {current.contentMd.trim() ? (
                <MarkdownView
                  content={hasCloze(current.contentMd) ? stripCloze(current.contentMd) : current.contentMd}
                />
              ) : (
                <div className="text-center text-sm text-neutral-400">
                  （无内容，仅凭名称回忆）
                </div>
              )}
            </div>
          </div>
        ) : (
          <div
            key="answer"
            className="anim-fade flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              {subjectName && <span className="text-xs text-neutral-400">{subjectName}</span>}
              {current.tags.slice(0, 3).map((tag) => (
                <Tag key={tag} color="primary" fill="outline">
                  {tag}
                </Tag>
              ))}
            </div>
            {isCloze ? (
              /* 挖空知识点：答题面/核对面同一 ClozeView——空位点击单空自测（原地填词），
                 显示内容后其余空按序错峰填入。key 不换、元素不重建，下划线以过渡渐隐 */
              <div className="flex min-h-0 flex-1 flex-col justify-center py-4">
                <ClozeView
                  content={current.contentMd}
                  revealed={revealed ? allBlanks : undefined}
                  selfTested={selfTested}
                  onBlankClick={revealed ? undefined : handleBlankClick}
                />
                <p className="mt-4 text-center text-xs text-neutral-400">
                  {revealed ? '已核对全部空位，请在下方评分' : '点击空位可提前核对，再显示核对'}
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-1 items-center justify-center px-2">
                  <h1 className="text-center text-3xl font-semibold tracking-tight break-words text-neutral-900">
                    {current.name}
                  </h1>
                </div>
                <p className="pb-2 text-center text-xs text-neutral-400">
                  先在脑海中回忆，再显示内容
                </p>
              </>
            )}
          </div>
        )}
      </div>

      {/* 底部操作栏：位于 TabBar 之上（页面本身在 TabBar 上方的 flex 区域内） */}
      <div className="border-t border-neutral-100 bg-white p-3">
        {revealed ? (
          <RatingButtons card={current.card} disabled={busy} onRate={handleRate} />
        ) : (
          <Button
            block
            size="large"
            color="primary"
            className="tap-scale"
            onClick={() => setRevealedId(current.id)}
          >
            显示内容
          </Button>
        )}
      </div>
    </div>
  )
}
