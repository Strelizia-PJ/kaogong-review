import { describe, expect, it } from 'vitest'
import { formatInterval } from './interval'

describe('formatInterval 间隔文案', () => {
  const now = new Date(2026, 8, 9, 12, 0, 0)
  const dueAfter = (ms: number) => new Date(now.getTime() + ms)

  const MINUTE = 60_000
  const HOUR = 60 * MINUTE
  const DAY = 24 * HOUR

  it('小于 1 小时显示「约 N 分钟」', () => {
    expect(formatInterval(dueAfter(0), now)).toBe('约 0 分钟')
    expect(formatInterval(dueAfter(30_000), now)).toBe('约 1 分钟')
    expect(formatInterval(dueAfter(10 * MINUTE), now)).toBe('约 10 分钟')
    expect(formatInterval(dueAfter(59 * MINUTE), now)).toBe('约 59 分钟')
  })

  it('满 1 小时即切换为「约 N 小时」', () => {
    expect(formatInterval(dueAfter(HOUR), now)).toBe('约 1 小时')
    expect(formatInterval(dueAfter(90 * MINUTE), now)).toBe('约 2 小时')
    expect(formatInterval(dueAfter(5 * HOUR), now)).toBe('约 5 小时')
    expect(formatInterval(dueAfter(23 * HOUR), now)).toBe('约 23 小时')
  })

  it('满 1 天即切换为「N 天」，四舍五入到整数天', () => {
    expect(formatInterval(dueAfter(DAY), now)).toBe('1 天')
    expect(formatInterval(dueAfter(36 * HOUR), now)).toBe('2 天')
    expect(formatInterval(dueAfter(10 * DAY + 12 * HOUR), now)).toBe('11 天')
    expect(formatInterval(dueAfter(10 * DAY), now)).toBe('10 天')
  })

  it('分钟与小时、小时与天的边界值归入后一档', () => {
    expect(formatInterval(dueAfter(59 * MINUTE + 59_999), now)).toBe('约 60 分钟')
    expect(formatInterval(dueAfter(23 * HOUR + 59 * MINUTE + 59_999), now)).toBe('约 24 小时')
  })
})
