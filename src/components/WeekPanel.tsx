import { useMemo, useState, type TouchEvent as ReactTouchEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Dialog, Input, Toast } from 'antd-mobile'
import { db } from '../db/db'
import { getReviewCountsByDay, getStudyMinutesByDay } from '../db/queries'
import { getStudyRecordByDay, saveStudyRecord } from '../db/repos'
import { startOfWeekLocal, toLocalDateKey } from '../utils/datetime'
import { formatMinutes } from '../utils/format'

/** 横轴标签折线/柱状共用：周一..周日 */
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const

interface WeekDay {
  key: string
  label: (typeof WEEKDAY_LABELS)[number]
  /** 未来天（晚于今天）：折线不画点、柱状灰槽不可点、弹窗不可选 */
  future: boolean
}

/** 折线图 SVG 画布宽高（等比缩放到容器宽度，高约 96px） */
const LINE_W = 336
const LINE_H = 96
const LINE_PAD_TOP = 10
const LINE_PAD_BOTTOM = 6

/** 近一周复习折线：7 点折线 + 数据点圆点，未来天不画（SVG 自研，不用 canvas） */
function ReviewLine({ days, data }: { days: WeekDay[]; data: Record<string, number> }) {
  const max = Math.max(1, ...days.filter((d) => !d.future).map((d) => data[d.key] ?? 0))
  const points = days.map((d, i) => ({
    key: d.key,
    x: ((i + 0.5) / 7) * LINE_W,
    y: LINE_PAD_TOP + (1 - (data[d.key] ?? 0) / max) * (LINE_H - LINE_PAD_TOP - LINE_PAD_BOTTOM),
    future: d.future,
  }))
  const visible = points.filter((p) => !p.future)
  return (
    <svg viewBox={`0 0 ${LINE_W} ${LINE_H}`} className="h-[96px] w-full">
      {/* 基线 */}
      <line x1={0} x2={LINE_W} y1={LINE_H - LINE_PAD_BOTTOM} y2={LINE_H - LINE_PAD_BOTTOM} className="stroke-neutral-200" />
      {/* 数据加载完成前不渲染折线，占位由父级保证 */}
      {visible.length > 0 && (
        <polyline
          points={visible.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke="var(--adm-color-primary)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {visible.map((p) => (
        <circle key={p.key} cx={p.x} cy={p.y} r={3} fill="var(--adm-color-primary)" />
      ))}
    </svg>
  )
}

/** 柱状绝对刻度：6 小时铺满轨道（与时长热力图色阶上限一致），超出按满格封顶 */
const FULL_TRACK_MINUTES = 360

/** 学习时长柱状：柱高按实际时长等比（360 分钟 = 满格）；今天及以前可点录入 */
function MinutesBars({
  days,
  data,
  onPick,
}: {
  days: WeekDay[]
  data: Record<string, number>
  onPick: (dayKey: string) => void
}) {
  return (
    <div className="grid grid-cols-7 gap-1">
      {days.map((d) => {
        const minutes = data[d.key] ?? 0
        return (
          <div key={d.key} className="flex flex-col items-center">
            {/* 柱顶分钟数：0 省略；固定占位高度避免出现/消失时跳动 */}
            <span className="h-4 text-[10px] leading-4 tabular-nums text-neutral-400">
              {minutes > 0 ? minutes : ''}
            </span>
            <div
              className={`relative h-[64px] w-full ${d.future ? '' : 'tap-scale cursor-pointer'}`}
              onClick={d.future ? undefined : () => onPick(d.key)}
            >
              {/* 灰槽轨道；未来天纯灰不可点 */}
              <div className={`absolute inset-x-1 inset-y-0 bg-neutral-100 ${d.future ? 'opacity-60' : ''}`} />
              <div
                className="absolute inset-x-1 bottom-0 bg-[color:var(--adm-color-text)]"
                style={{ height: `${Math.min(100, (minutes / FULL_TRACK_MINUTES) * 100)}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 本周面板：近一周复习折线 + 学习时长柱状 + 录入弹窗；支持左右滑动/箭头按周切换 */
export default function WeekPanel() {
  // 周偏移：0 = 本周，-1 = 上周……；monday 随之平移，折线/柱状 live 查询自动刷新
  const [weekOffset, setWeekOffset] = useState(0)
  const monday = useMemo(() => {
    const d = startOfWeekLocal()
    d.setDate(d.getDate() + weekOffset * 7)
    return d
  }, [weekOffset])
  const todayKey = toLocalDateKey(new Date())
  const isCurrentWeek = weekOffset === 0

  const days: WeekDay[] = WEEKDAY_LABELS.map((label, i) => {
    const d = new Date(monday)
    d.setDate(d.getDate() + i)
    const key = toLocalDateKey(d)
    return { key, label, future: key > todayKey }
  })

  // 周区间文案（历史周显示，如 9/1 – 9/7）
  const sunday = new Date(monday)
  sunday.setDate(sunday.getDate() + 6)
  const rangeLabel = `${monday.getMonth() + 1}/${monday.getDate()} – ${sunday.getMonth() + 1}/${sunday.getDate()}`

  const reviewData = useLiveQuery(() => getReviewCountsByDay(db, monday), [monday])
  const studyData = useLiveQuery(() => getStudyMinutesByDay(db, toLocalDateKey(monday)), [monday])

  // 触摸滑动切周：水平位移 >40px 且大于垂直位移时翻周（记录起点即可判定）
  const [touchStart, setTouchStart] = useState<{ x: number; y: number } | null>(null)
  const handleTouchStart = (e: ReactTouchEvent) => {
    const t = e.touches[0]
    if (!t) return
    setTouchStart({ x: t.clientX, y: t.clientY })
  }
  const handleTouchEnd = (e: ReactTouchEvent) => {
    const t = e.changedTouches[0]
    if (!touchStart || !t) return
    const dx = t.clientX - touchStart.x
    const dy = t.clientY - touchStart.y
    setTouchStart(null)
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return
    // 右滑 = 看更早的周（内容左移），左滑 = 回 newer
    setWeekOffset((prev) => (dx > 0 ? prev - 1 : Math.min(0, prev + 1)))
  }

  // 录入弹窗：null 关闭；dayKey 预选天，hours/minutes 为输入框字符串
  const [dialog, setDialog] = useState<{ dayKey: string; hours: string; minutes: string } | null>(null)

  /** 打开弹窗：预选该天；已有记录则预填其时长 */
  const openDialog = (dayKey: string) => {
    const existing = studyData?.[dayKey] ?? 0
    setDialog({
      dayKey,
      hours: existing > 0 ? String(Math.floor(existing / 60)) : '',
      minutes: existing > 0 ? String(existing % 60) : '',
    })
  }

  /** 保存：校验 → 同日已有不同记录先确认覆盖 → saveStudyRecord */
  const handleSave = async () => {
    if (!dialog) return
    const h = Number(dialog.hours)
    const m = Number(dialog.minutes)
    if (!Number.isInteger(h) || h < 0 || h > 24 || !Number.isInteger(m) || m < 0 || m > 1440) {
      Toast.show({ content: '请输入整数时长：时 0-24，分 0-1440，总计不超过 24 小时' })
      return
    }
    const total = h * 60 + m
    if (total < 1 || total > 1440) {
      Toast.show({ content: '单日学习时长需在 1 分钟到 24 小时之间' })
      return
    }
    const existing = await getStudyRecordByDay(db, dialog.dayKey)
    if (existing && existing.minutes !== total) {
      const confirmed = await Dialog.confirm({
        content: `该日已记录 ${formatMinutes(existing.minutes)}，将覆盖为 ${formatMinutes(total)}。`,
      })
      if (!confirmed) return
    }
    await saveStudyRecord(db, { dayKey: dialog.dayKey, minutes: total })
    setDialog(null)
    Toast.show({ content: '已记录', icon: 'success', duration: 750 })
  }

  // 周日均：只统计当前视图周内（且非未来）有记录的天。
  // studyData 查询无上限（>= 周一），历史周视图会带回更晚周的数据，必须按当周 7 天过滤
  const recorded = days
    .filter((d) => !d.future)
    .map((d) => studyData?.[d.key] ?? 0)
    .filter((n) => n > 0)
  const avg =
    recorded.length > 0 ? Math.round(recorded.reduce((sum, n) => sum + n, 0) / recorded.length) : null

  return (
    <div
      className="flex h-full flex-col"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* 头部行：‹ 周标题 › + 日均 + 录入（录入仅本周视图提供，历史周走柱状格点击） */}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label="上一周"
            className="bg-transparent px-1 text-base text-neutral-500 tap-scale"
            onClick={() => setWeekOffset((prev) => prev - 1)}
          >
            ‹
          </button>
          <span className="min-w-[4.5rem] text-center text-sm font-medium text-neutral-900">
            {isCurrentWeek ? '本周学习' : rangeLabel}
          </span>
          <button
            type="button"
            aria-label="下一周"
            disabled={isCurrentWeek}
            className="bg-transparent px-1 text-base text-neutral-500 tap-scale disabled:text-neutral-300"
            onClick={() => setWeekOffset((prev) => Math.min(0, prev + 1))}
          >
            ›
          </button>
        </span>
        <span className="text-xs text-neutral-400">
          {avg === null ? '暂无记录' : `${isCurrentWeek ? '本周' : rangeLabel} 日均 ${formatMinutes(avg)}`}
        </span>
        {isCurrentWeek ? (
          <span
            className="cursor-pointer border border-neutral-300 px-2 py-0.5 text-xs text-neutral-600 tap-scale"
            onClick={() => openDialog(todayKey)}
          >
            录入
          </span>
        ) : (
          <span className="px-2 py-0.5 text-xs opacity-0">占位</span>
        )}
      </div>

      <div className="no-scrollbar mt-2 flex-1 overflow-y-auto">
        {/* 近一周复习折线 */}
        <p className="text-xs text-neutral-500">复习次数</p>
        {reviewData === undefined ? (
          <div className="h-[96px]" /> // 占位防加载跳动
        ) : (
          <ReviewLine days={days} data={reviewData} />
        )}

        {/* 学习时长柱状 */}
        <p className="mt-2 text-xs text-neutral-500">学习时长</p>
        {studyData === undefined ? (
          <div className="h-[84px]" />
        ) : (
          <MinutesBars days={days} data={studyData} onPick={openDialog} />
        )}

        {/* 折线/柱状共用的横轴标签 */}
        <div className="mt-1 grid grid-cols-7 gap-1 text-center text-xs text-neutral-400">
          {WEEKDAY_LABELS.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
      </div>

      {/* 录入弹窗 */}
      <Dialog
        visible={dialog !== null}
        title="记录学习时长"
        content={
          dialog && (
            <div className="pt-2">
              {/* 星期 chips：仅今天及以前可选 */}
              <div className="grid grid-cols-7 gap-1">
                {days.map((d) => (
                  <span
                    key={d.key}
                    className={`flex h-8 cursor-pointer items-center justify-center text-xs ${
                      d.future
                        ? 'bg-neutral-100 text-neutral-300 opacity-60'
                        : dialog.dayKey === d.key
                          ? 'bg-[color:var(--adm-color-text)] text-[color:var(--adm-color-background-body)]'
                          : 'bg-neutral-100 text-neutral-600'
                    }`}
                    onClick={
                      d.future
                        ? undefined
                        : () => openDialog(d.key)
                    }
                  >
                    {d.label}
                  </span>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  placeholder="0"
                  aria-label="小时"
                  value={dialog.hours}
                  onChange={(v) => setDialog({ ...dialog, hours: v })}
                  className="flex-1"
                />
                <span className="text-sm text-neutral-500">时</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="0"
                  aria-label="分钟"
                  value={dialog.minutes}
                  onChange={(v) => setDialog({ ...dialog, minutes: v })}
                  className="flex-1"
                />
                <span className="text-sm text-neutral-500">分</span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-neutral-500">可直接填写总分钟数，也可填写小时＋分钟。保存将覆盖当天原有时长。</p>
            </div>
          )
        }
        actions={[
          { key: 'cancel', text: '取消', onClick: () => setDialog(null) },
          { key: 'save', text: '保存', bold: true, onClick: () => void handleSave() },
        ]}
        onClose={() => setDialog(null)}
      />
    </div>
  )
}
