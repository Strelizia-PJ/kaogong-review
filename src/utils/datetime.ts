/** 本地今天 00:00:00.000 */
export function startOfTodayLocal(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/** 本周周一 00:00:00.000（一周从周一起：周二是本周第二天） */
export function startOfWeekLocal(now: Date = new Date()): Date {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

/** 本地明天 00:00:00.000（复习队列判定用 due < 该值） */
export function endOfTodayLocal(): Date {
  const d = startOfTodayLocal()
  d.setDate(d.getDate() + 1)
  return d
}

/** iso 表示的时刻与 d 是否为本地同一天 */
export function isSameLocalDay(iso: string, d = new Date()): boolean {
  const t = new Date(iso)
  return (
    t.getFullYear() === d.getFullYear() &&
    t.getMonth() === d.getMonth() &&
    t.getDate() === d.getDate()
  )
}

/** 本地日期键 'YYYY-MM-DD'（热力图按日聚合用） */
export function toLocalDateKey(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 学习日边界（Anki 惯例）：从复习时刻所属「学习日」（本地 04:00 起算的一天）
 * + scheduledDays 天的那个学习日开始时刻。晚复习不再把到期钟点推迟到次日同一时刻；
 * 凌晨 0-4 点的复习归属前一个学习日，避免 23:50 复习 00:10 重现。
 */
export function learningDayDue(now: Date, scheduledDays: number): Date {
  if (!Number.isInteger(scheduledDays) || scheduledDays < 1) {
    throw new Error(`scheduledDays 须为 >=1 的整数，收到 ${scheduledDays}`)
  }
  const base = new Date(now)
  base.setHours(0, 0, 0, 0)
  if (now.getHours() < 4) base.setDate(base.getDate() - 1) // 凌晨 0-4 点归属前一个学习日
  base.setDate(base.getDate() + scheduledDays)
  base.setHours(4, 0, 0, 0)
  return base
}

/**
 * 考试日期 'YYYY-MM-DD'（本地日历日）距 now（默认当前时刻）的本地日历日差：
 * 只比日期不比时刻，同日 0、明天 1、昨天 -1；用整日毫秒数取整，夏令时日（23/25 小时）不产生偏差。
 */
export function daysUntilExam(examDate: string, now: Date = new Date()): number {
  const [y, m, d] = examDate.split('-').map(Number)
  const exam = new Date(y, m - 1, d)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((exam.getTime() - today.getTime()) / 86_400_000)
}
