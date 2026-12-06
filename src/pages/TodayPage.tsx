import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Button, NavBar, Skeleton } from 'antd-mobile'
import { useNavigate } from 'react-router-dom'
import { db } from '../db/db'
import { getReviewCountsByDay, getStats, getStudyMinutesByDay } from '../db/queries'
import { getUserSettings } from '../db/repos'
import Heatmap, { HeatmapLegend, MINUTE_LADDER, MINUTE_THRESHOLDS } from '../components/Heatmap'
import WeekPanel from '../components/WeekPanel'
import { daysUntilExam, startOfTodayLocal, toLocalDateKey } from '../utils/datetime'
import { formatMinutes } from '../utils/format'
import { useCountUp } from '../utils/useCountUp'
import { useIsWideScreen } from '../utils/useIsWideScreen'

const STAT_LABELS = ['今日待复习', '今日已复习', '总知识点', '累计复习次数'] as const

/** 热力图指标：复习时长（默认展示） / 复习次数 */
type HeatmapMetric = 'minutes' | 'count'

/** 今日页专属入场参数：比全局 anim-* 类稍慢，错峰 75ms（需求三） */
const RISE_DURATION = 460
const STAGGER_STEP = 75

function StatCard(props: {
  label: string
  value: number
  /** 入场错峰延迟（ms） */
  delay: number
  emphasized?: boolean
}) {
  const display = useCountUp(props.value, 800)
  return (
    <div
      className="anim-rise border border-neutral-100 bg-white p-4"
      style={{
        animationDelay: `${props.delay}ms`,
        animationDuration: `${RISE_DURATION}ms`,
      }}
    >
      <p className="text-xs tracking-[0.5px] text-neutral-500">{props.label}</p>
      <p
        className={`mt-1 text-3xl font-light tabular-nums ${
          props.emphasized ? 'text-[color:var(--rh-accent)]' : 'text-neutral-900'
        }`}
      >
        {Math.round(display)}
      </p>
    </div>
  )
}

/** 考试倒计时方形徽标：未设置考试日期时不渲染；≤30 天且未过期用琥珀警示 */
function ExamCountdownBadge(props: { now: Date }) {
  const settings = useLiveQuery(() => getUserSettings(db))
  const examDate = settings?.examDate
  if (!examDate) return null
  const days = daysUntilExam(examDate, props.now)
  const text =
    days > 1
      ? `距考试还有 ${days} 天`
      : days === 1
        ? '明天考试'
        : days === 0
          ? '今天考试'
          : '考试已结束'
  const urgent = days >= 0 && days <= 30
  return (
    <span className={`anim-fade rh-badge ${urgent ? 'rh-badge-urgent' : 'text-neutral-600'}`}>
      {text}
    </span>
  )
}

export default function TodayPage() {
  const navigate = useNavigate()

  // 30 秒心跳推进 now：跨日（本地 00:00 之后）倒计时徽标自动翻转，无需重新进入页面
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const stats = useLiveQuery(() => getStats(db))
  // 热力图周数响应式：桌面双栏下并排卡片更宽，可多展示 8 周
  const weeks = useIsWideScreen() ? 20 : 12
  // 今天 - (weeks × 7 - 1) 天：含今天共 weeks × 7 天，与 Heatmap 首列（今天所在周的周一）对齐
  const since = useMemo(() => {
    const d = startOfTodayLocal()
    d.setDate(d.getDate() - (weeks * 7 - 1))
    return d
  }, [weeks])
  const heatmapData = useLiveQuery(() => getReviewCountsByDay(db, since), [since])
  const studyData = useLiveQuery(() => getStudyMinutesByDay(db, toLocalDateKey(since)), [since])
  // 热力图指标切换：默认展示复习时长
  const [metric, setMetric] = useState<HeatmapMetric>('minutes')
  const activeData = metric === 'minutes' ? studyData : heatmapData
  const heatTotal =
    activeData === undefined
      ? undefined
      : Object.values(activeData).reduce((sum, n) => sum + n, 0)
  const heatTotalText =
    heatTotal === undefined ? '—' : metric === 'minutes' ? formatMinutes(heatTotal) : `${heatTotal} 次`

  // undefined = 首次加载中（与 ReviewPage 一致，避免闪现全 0）
  if (stats === undefined) {
    return (
      <div>
        <NavBar back={null} right={<ExamCountdownBadge now={now} />}>今日</NavBar>
        {/* 与统计卡同构的骨架占位 */}
        <div className="grid grid-cols-2 gap-3 p-4 pb-3 lg:grid-cols-4">
          {STAT_LABELS.map((label) => (
            <div key={label} className="border border-neutral-100 bg-white p-4">
              <p className="text-xs tracking-[0.5px] text-neutral-500">{label}</p>
              <Skeleton.Title animated />
            </div>
          ))}
        </div>
      </div>
    )
  }

  const { dueToday, reviewedToday, totalKnowledgePoints, totalReviews } = stats
  const todayTotal = reviewedToday + dueToday
  const progress = todayTotal > 0 ? reviewedToday / todayTotal : 0

  return (
    <div>
      <NavBar back={null} right={<ExamCountdownBadge now={now} />}>今日</NavBar>

      {/* 统计卡 2×2（桌面 1×4）：入场错峰 + 数字滚动（今日页专属 460ms/75ms 节奏） */}
      <div className="grid grid-cols-2 gap-3 p-4 pb-3 lg:grid-cols-4">
        <StatCard label="今日待复习" value={dueToday} delay={0} emphasized={dueToday > 0} />
        <StatCard label="今日已复习" value={reviewedToday} delay={STAGGER_STEP} />
        <StatCard label="总知识点" value={totalKnowledgePoints} delay={STAGGER_STEP * 2} />
        <StatCard label="累计复习次数" value={totalReviews} delay={STAGGER_STEP * 3} />
      </div>

      {/* 今日进度条：分母为 0（既无待复习也无已复习）时不显示。参考站 .wb-rule：2px 细轨 + 墨色填充 */}
      {todayTotal > 0 && (
        <div className="mx-4 border border-neutral-100 bg-white p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-xs tracking-[0.5px] text-neutral-500">今日进度</span>
            <span className="text-xs text-neutral-400">
              {reviewedToday} / {todayTotal}
            </span>
          </div>
          <div className="mt-2 h-0.5 bg-neutral-100">
            <div
              className="h-full bg-[color:var(--adm-color-text)] transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* 主 CTA */}
      <div className="p-4">
        <Button
          block
          size="large"
          color="primary"
          className="tap-scale"
          onClick={() => navigate('/review')}
        >
          {dueToday > 0 ? '开始复习' : '今日已无待复习，随便看看'}
        </Button>
      </div>

      {/* 热力图 + 本周面板：移动端纵向堆叠，桌面端并排（lg:mx-0 去掉卡内边距，改用列间距，避免双倍边距） */}
      <div className="grid lg:grid-cols-2 lg:gap-3">
        {/* 复习热力图卡：整卡点击进入统计页，约半屏高、内容垂直居中（box-border：项目无 preflight，padding 需计入 vh 高度） */}
        <div
          className="anim-fade mx-4 mt-3 flex h-[46vh] cursor-pointer flex-col border border-neutral-100 bg-white p-4 box-border lg:mx-0"
          style={{ animationDelay: `${STAGGER_STEP * 4}ms`, animationDuration: `${RISE_DURATION}ms` }}
          onClick={() => navigate('/stats')}
        >
          <div className="flex items-center justify-between">
            <span className="rh-kicker">HEATMAP / 复习热力图</span>
            {/* 指标切换：默认时长；阻止冒泡避免触发整卡跳转统计页 */}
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
                  onClick={(e) => {
                    e.stopPropagation()
                    setMetric(key)
                  }}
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
          <div className="flex flex-1 flex-col justify-center gap-4">
            <Heatmap
              data={activeData ?? {}}
              weeks={weeks}
              fill
              thresholds={metric === 'minutes' ? MINUTE_THRESHOLDS : undefined}
              ladder={metric === 'minutes' ? MINUTE_LADDER : undefined}
              formatValue={metric === 'minutes' ? formatMinutes : undefined}
            />
            <div className="flex items-center justify-center gap-4">
              <HeatmapLegend ladder={metric === 'minutes' ? MINUTE_LADDER : undefined} />
              <span className="text-xs text-neutral-400">
                近 {weeks} 周共 {heatTotalText}
              </span>
            </div>
          </div>
        </div>

        {/* 本周面板：近一周复习折线 + 学习时长柱状 + 录入，约半屏高 */}
        <div
          className="anim-rise mx-4 mb-3 mt-3 h-[46vh] overflow-hidden border border-neutral-100 bg-white p-4 box-border lg:mx-0"
          style={{ animationDelay: `${STAGGER_STEP * 5}ms`, animationDuration: `${RISE_DURATION}ms` }}
        >
          <WeekPanel />
        </div>
      </div>
    </div>
  )
}
