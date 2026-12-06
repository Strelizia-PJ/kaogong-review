import { useLiveQuery } from 'dexie-react-hooks'
import { NavBar } from 'antd-mobile'
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../db/db'
import { getReviewCountsByDay, getStudyMinutesByDay } from '../db/queries'
import Heatmap, { HeatmapLegend, MINUTE_LADDER, MINUTE_THRESHOLDS } from '../components/Heatmap'
import { startOfTodayLocal, toLocalDateKey } from '../utils/datetime'
import { formatMinutes } from '../utils/format'
import { goBackOr } from '../utils/back'

/** 'YYYY-MM-DD' → 'M月D日' */
function monthDayLabel(key: string): string {
  const [, m, d] = key.split('-')
  return `${Number(m)}月${Number(d)}日`
}

/**
 * 连续天数（口径：连续自然日均有 ≥1 次复习，仅在数据窗口 since..today 内统计）。
 * 当前连续：今天有复习则以今天为锚点，否则以昨天为锚点（两天都没有则为 0），向回逐日数；
 * 最长连续：窗口内逐日扫描取最大连续段。
 */
function computeStreaks(
  data: Record<string, number>,
  since: Date,
  today: Date,
): { current: number; longest: number } {
  const reviewed = new Set<string>()
  for (const [key, count] of Object.entries(data)) {
    if (count > 0) reviewed.add(key)
  }
  const days: boolean[] = []
  for (let d = new Date(since); d <= today; d.setDate(d.getDate() + 1)) {
    days.push(reviewed.has(toLocalDateKey(d)))
  }
  let longest = 0
  let run = 0
  for (const has of days) {
    run = has ? run + 1 : 0
    if (run > longest) longest = run
  }
  let current = 0
  let i = days.length - 1
  if (!days[i]) i -= 1 // 今天未复习则从昨天起算；昨天也没有则为 0
  while (i >= 0 && days[i]) {
    current += 1
    i -= 1
  }
  return { current, longest }
}

/** 热力图指标：复习时长（默认展示） / 复习次数 */
type HeatmapMetric = 'minutes' | 'count'

export default function StatsPage() {
  const navigate = useNavigate()
  const since = useMemo(() => {
    const d = startOfTodayLocal()
    d.setDate(d.getDate() - 365)
    return d
  }, [])
  const heatmapData = useLiveQuery(() => getReviewCountsByDay(db, since), [since])
  const studyData = useLiveQuery(() => getStudyMinutesByDay(db, toLocalDateKey(since)), [since])
  // 热力图指标切换：默认展示复习时长
  const [metric, setMetric] = useState<HeatmapMetric>('minutes')
  const activeData = metric === 'minutes' ? studyData : heatmapData
  // 选中态只存日期键，数值随当前指标口径派生（切换指标后选中日期保留）
  const [selected, setSelected] = useState<string | null>(null)

  // 年图宽度由 weeks 决定、首帧即固定，挂载后直接滚到最右端（当前）
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [])

  // PC 端滚轮横滚：纵向滚轮增量映射为横向平移（React 的 onWheel 是 passive 的，
  // preventDefault 需原生非 passive 监听）
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        el.scrollLeft += e.deltaY
        e.preventDefault()
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // PC 端鼠标拖拽平移：位移超阈值后视为拖动并抑制松手时的日期格选中（触摸端原生滑动不受影响）
  const drag = useRef({ active: false, startX: 0, startLeft: 0, moved: false })
  const onDragPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    drag.current = { active: true, startX: e.clientX, startLeft: scrollRef.current?.scrollLeft ?? 0, moved: false }
    // 指针捕获让移出容器也能继续拖动；个别环境无活动指针会抛错，忽略即可
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* noop */
    }
  }
  const onDragPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current.active || !scrollRef.current) return
    const dx = e.clientX - drag.current.startX
    if (Math.abs(dx) > 4) drag.current.moved = true
    scrollRef.current.scrollLeft = drag.current.startLeft - dx
  }
  const onDragPointerEnd = () => {
    drag.current.active = false
  }
  const onDragClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (drag.current.moved) {
      e.stopPropagation()
      e.preventDefault()
      drag.current.moved = false
    }
  }

  const total = heatmapData === undefined ? 0 : Object.values(heatmapData).reduce((sum, n) => sum + n, 0)
  const minutesTotal = studyData === undefined ? 0 : Object.values(studyData).reduce((sum, n) => sum + n, 0)
  const streaks = useMemo(
    () => (heatmapData === undefined ? undefined : computeStreaks(heatmapData, since, startOfTodayLocal())),
    [heatmapData, since],
  )

  return (
    <div className="anim-fade pb-20">
      <NavBar onBack={() => goBackOr(navigate, '/')}>复习统计</NavBar>

      <div className="p-4">
        {/* 顶部汇总：参考站 .wb-large —— 300 字重细数字 + tabular-nums */}
        <div className="border border-neutral-100 bg-white p-4">
          <div className="flex items-baseline justify-between">
            <span className="rh-kicker">STATS / 近一年共</span>
            <span className="text-2xl font-light tabular-nums text-neutral-900">
              {activeData === undefined
                ? '—'
                : metric === 'minutes'
                  ? formatMinutes(minutesTotal)
                  : `${total} 次`}
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-400">
            当前连续 {streaks ? streaks.current : '—'} 天 · 最长连续{' '}
            {streaks ? streaks.longest : '—'} 天
          </p>
        </div>

        {/* 年图卡：头部（kicker + 指标切换）固定可见，内层滚动容器横向滑动查看全年（无滚动条）；
            PC 端鼠标拖拽/滚轮横滚，默认定位到最右端（当前） */}
        <div className="mt-3 border border-neutral-100 bg-white">
          <div className="flex items-center justify-between p-4 pb-3">
            <span className="rh-kicker">HEATMAP / 复习热力图</span>
            {/* 指标切换：默认时长；此处无整卡点击跳转，无需阻止冒泡 */}
            <span className="flex items-center gap-1.5">
              {(
                [
                  { key: 'minutes', label: '时长' },
                  { key: 'count', label: '次数' },
                ] as const
              ).map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMetric(key)}
                  className={
                    'px-2 py-0.5 text-xs tap-scale ' +
                    (metric === key
                      ? 'bg-[color:var(--adm-color-text)] text-[color:var(--adm-color-background-body)]'
                      : 'border border-neutral-300 text-neutral-500')
                  }
                >
                  {label}
                </button>
              ))}
            </span>
          </div>
          <div
            ref={scrollRef}
            className="no-scrollbar cursor-grab select-none overflow-x-auto p-4 pt-0 active:cursor-grabbing"
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerEnd}
            onPointerCancel={onDragPointerEnd}
            onClickCapture={onDragClickCapture}
          >
            <Heatmap
              data={activeData ?? {}}
              weeks={53}
              selectedKey={selected ?? undefined}
              onDayClick={(key) => setSelected(key)}
              thresholds={metric === 'minutes' ? MINUTE_THRESHOLDS : undefined}
              ladder={metric === 'minutes' ? MINUTE_LADDER : undefined}
              formatValue={metric === 'minutes' ? formatMinutes : undefined}
            />
          </div>
        </div>

        {/* 选中日信息：占位高度避免出现/消失时跳动；数值随当前指标口径显示 */}
        <p className="mt-2 min-h-5 text-xs text-neutral-500">
          {selected
            ? activeData === undefined
              ? monthDayLabel(selected)
              : metric === 'minutes'
                ? `${monthDayLabel(selected)} · ${formatMinutes(activeData[selected] ?? 0)}`
                : `${monthDayLabel(selected)} · ${activeData[selected] ?? 0} 次`
            : ''}
        </p>

        {/* 图例 + 连续打卡口径说明（连续打卡始终按次数口径统计，不随指标切换） */}
        <div className="mt-1 flex items-center justify-between">
          <HeatmapLegend ladder={metric === 'minutes' ? MINUTE_LADDER : undefined} />
          <span className="text-xs text-neutral-400">连续打卡 = 连续自然日均有 ≥1 次复习</span>
        </div>
      </div>
    </div>
  )
}
