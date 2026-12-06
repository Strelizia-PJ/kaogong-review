const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * 将卡片下次到期时间与当前时间的差值格式化为人类可读间隔：
 * 小于 1 小时 →「约 N 分钟」；小于 1 天 →「约 N 小时」；否则 →「N 天」（四舍五入到整数天）。
 */
export function formatInterval(due: Date, now: Date): string {
  const ms = due.getTime() - now.getTime()
  if (ms < HOUR_MS) {
    return `约 ${Math.round(ms / MINUTE_MS)} 分钟`
  }
  if (ms < DAY_MS) {
    return `约 ${Math.round(ms / HOUR_MS)} 小时`
  }
  return `${Math.round(ms / DAY_MS)} 天`
}
