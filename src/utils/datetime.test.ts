import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { daysUntilExam, endOfTodayLocal, isSameLocalDay, learningDayDue, startOfTodayLocal, startOfWeekLocal, toLocalDateKey } from './datetime'

describe('datetime 本地时区工具', () => {
  beforeEach(() => {
    // 只冻结 Date，不影响 IndexedDB/Promise 等异步设施
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('startOfTodayLocal 返回本地今天 00:00:00.000', () => {
    vi.setSystemTime(new Date(2026, 8, 9, 15, 30, 45, 678))
    const start = startOfTodayLocal()
    expect(start.getFullYear()).toBe(2026)
    expect(start.getMonth()).toBe(8)
    expect(start.getDate()).toBe(9)
    expect(start.getHours()).toBe(0)
    expect(start.getMinutes()).toBe(0)
    expect(start.getSeconds()).toBe(0)
    expect(start.getMilliseconds()).toBe(0)
  })

  it('endOfTodayLocal 返回本地明天 00:00:00.000', () => {
    vi.setSystemTime(new Date(2026, 8, 9, 23, 59, 59, 999))
    const end = endOfTodayLocal()
    expect(end.getFullYear()).toBe(2026)
    expect(end.getMonth()).toBe(8)
    expect(end.getDate()).toBe(10)
    expect(end.getHours()).toBe(0)
    expect(end.getMinutes()).toBe(0)
    expect(end.getSeconds()).toBe(0)
    expect(end.getMilliseconds()).toBe(0)
  })

  it('endOfTodayLocal 跨月跨年也正确', () => {
    vi.setSystemTime(new Date(2026, 11, 31, 12, 0))
    const end = endOfTodayLocal()
    expect(end.getFullYear()).toBe(2027)
    expect(end.getMonth()).toBe(0)
    expect(end.getDate()).toBe(1)
  })

  it('本地一天内任意时刻都小于 endOfTodayLocal，次日 00:00 不小于', () => {
    vi.setSystemTime(new Date(2026, 8, 9, 15, 0))
    const end = endOfTodayLocal()
    expect(new Date(2026, 8, 9, 0, 0, 0, 0).getTime()).toBeLessThan(end.getTime())
    expect(new Date(2026, 8, 9, 23, 59, 59, 999).getTime()).toBeLessThan(end.getTime())
    expect(new Date(2026, 8, 10, 0, 0, 0, 0).getTime()).toBe(end.getTime())
  })

  it('isSameLocalDay 同一本地日为 true（含 00:00 与 23:59:59.999）', () => {
    const noon = new Date(2026, 8, 9, 12, 0, 0)
    expect(isSameLocalDay(new Date(2026, 8, 9, 0, 0, 0, 0).toISOString(), noon)).toBe(true)
    expect(isSameLocalDay(noon.toISOString(), noon)).toBe(true)
    expect(isSameLocalDay(new Date(2026, 8, 9, 23, 59, 59, 999).toISOString(), noon)).toBe(true)
  })

  it('isSameLocalDay 跨天/跨月/跨年为 false', () => {
    const noon = new Date(2026, 8, 9, 12, 0, 0)
    expect(isSameLocalDay(new Date(2026, 8, 10, 0, 0, 0, 1).toISOString(), noon)).toBe(false)
    expect(isSameLocalDay(new Date(2026, 8, 8, 18, 0).toISOString(), noon)).toBe(false)
    expect(isSameLocalDay(new Date(2026, 7, 9, 12, 0).toISOString(), noon)).toBe(false)
    expect(isSameLocalDay(new Date(2025, 8, 9, 12, 0).toISOString(), noon)).toBe(false)
  })

  it('isSameLocalDay 默认与当前时刻比较', () => {
    vi.setSystemTime(new Date(2026, 8, 9, 22, 0))
    expect(isSameLocalDay(new Date(2026, 8, 9, 6, 30).toISOString())).toBe(true)
    expect(isSameLocalDay(new Date(2026, 8, 8, 23, 0).toISOString())).toBe(false)
  })

  it('toLocalDateKey 输出本地日零填充 YYYY-MM-DD，不受 UTC 日期影响', () => {
    // 本地 9 月 9 日 00:30（UTC 前一天 16:30）：取本地日
    expect(toLocalDateKey(new Date(2026, 8, 9, 0, 30))).toBe('2026-09-09')
    expect(toLocalDateKey(new Date(2026, 8, 9, 23, 59, 59, 999))).toBe('2026-09-09')
    // 个位数月/日零填充
    expect(toLocalDateKey(new Date(2026, 0, 5, 12, 0))).toBe('2026-01-05')
    // 跨年边界
    expect(toLocalDateKey(new Date(2026, 11, 31, 12, 0))).toBe('2026-12-31')
    expect(toLocalDateKey(new Date(2027, 0, 1, 0, 0))).toBe('2027-01-01')
  })

  it('startOfWeekLocal 周一/周三/周日都归到同一周一（含跨月跨年）', () => {
    // 2026-08-31 是周一：本周的周一(31日)、周三(9/2)、下周日之前……同一周
    expect(toLocalDateKey(startOfWeekLocal(new Date(2026, 7, 31, 15, 30)))).toBe('2026-08-31')
    expect(toLocalDateKey(startOfWeekLocal(new Date(2026, 8, 2, 8, 0)))).toBe('2026-08-31')
    // 周日属于前一周：8/30（周日）归到 8/24（周一）
    expect(toLocalDateKey(startOfWeekLocal(new Date(2026, 7, 30, 23, 59)))).toBe('2026-08-24')
    // 周一当天任意时刻都返回当天 00:00
    const monday = startOfWeekLocal(new Date(2026, 7, 31, 23, 59, 59, 999))
    expect(toLocalDateKey(monday)).toBe('2026-08-31')
    expect(monday.getHours()).toBe(0)
    expect(monday.getMinutes()).toBe(0)
    expect(monday.getSeconds()).toBe(0)
    expect(monday.getMilliseconds()).toBe(0)
    // 跨月跨年：2027-01-01（周五）归到 2026-12-28（周一）
    expect(toLocalDateKey(startOfWeekLocal(new Date(2027, 0, 1, 12, 0)))).toBe('2026-12-28')
  })

  it('startOfWeekLocal 周日与次日周一归到相邻两周', () => {
    expect(toLocalDateKey(startOfWeekLocal(new Date(2026, 10, 29, 12, 0)))).toBe('2026-11-23')
    expect(toLocalDateKey(startOfWeekLocal(new Date(2026, 10, 30, 12, 0)))).toBe('2026-11-30')
  })

  it('daysUntilExam 同日 0、明天 1、昨天 -1，与 now 的时刻无关', () => {
    const exam = '2026-09-20'
    // 同日：任意时刻（00:00 / 23:59:59.999）都是 0
    expect(daysUntilExam(exam, new Date(2026, 8, 20, 0, 0, 0, 0))).toBe(0)
    expect(daysUntilExam(exam, new Date(2026, 8, 20, 23, 59, 59, 999))).toBe(0)
    // 明天 / 昨天：不考虑时分秒
    expect(daysUntilExam(exam, new Date(2026, 8, 19, 15, 30))).toBe(1)
    expect(daysUntilExam(exam, new Date(2026, 8, 21, 0, 0, 0, 1))).toBe(-1)
  })

  it('daysUntilExam 跨月/跨年按本地日历日差计算', () => {
    expect(daysUntilExam('2026-10-01', new Date(2026, 8, 20, 12, 0))).toBe(11)
    expect(daysUntilExam('2027-01-01', new Date(2026, 11, 25, 12, 0))).toBe(7)
    expect(daysUntilExam('2026-08-31', new Date(2026, 8, 5, 12, 0))).toBe(-5)
  })

  it('daysUntilExam 默认与当前时刻比较（本地时区语义）', () => {
    vi.setSystemTime(new Date(2026, 8, 20, 6, 0))
    expect(daysUntilExam('2026-09-20')).toBe(0)
    expect(daysUntilExam('2026-09-21')).toBe(1)
    expect(daysUntilExam('2026-09-19')).toBe(-1)
  })
})

describe('learningDayDue 学习日边界（04:00 起算一天）', () => {
  it('22:30 复习 +1 天：次日 04:00（次日 08:00 可复习，不再等到当晚 22:30）', () => {
    const due = learningDayDue(new Date(2026, 8, 9, 22, 30), 1)
    expect(due.getFullYear()).toBe(2026)
    expect(due.getMonth()).toBe(8)
    expect(due.getDate()).toBe(10)
    expect(due.getHours()).toBe(4)
    expect(due.getMinutes()).toBe(0)
    expect(due.getSeconds()).toBe(0)
    expect(due.getMilliseconds()).toBe(0)
    // 次日 08:00 已可复习
    expect(new Date(2026, 8, 10, 8, 0).getTime()).toBeGreaterThan(due.getTime())
  })

  it('03:00 复习归属前一个学习日：与前夜 22:30 同属一个学习日，+1 天都落在当日 04:00', () => {
    const due = learningDayDue(new Date(2026, 8, 9, 3, 0), 1)
    expect(due.getDate()).toBe(9)
    expect(due.getHours()).toBe(4)
    // 归属到 9/8 学习日后 +1 天即 9/9 04:00（相当于 9/8 03:00 起算 +25h）
    expect(learningDayDue(new Date(2026, 8, 8, 22, 30), 1).getTime()).toBe(due.getTime())
    expect(due.getTime() - new Date(2026, 8, 9, 3, 0).getTime()).toBe(3600_000)
  })

  it('04:00 整点复习 +1 天：次日 04:00，恰好 24 小时', () => {
    const due = learningDayDue(new Date(2026, 8, 9, 4, 0), 1)
    expect(due.getDate()).toBe(10)
    expect(due.getHours()).toBe(4)
    expect(due.getTime() - new Date(2026, 8, 9, 4, 0).getTime()).toBe(24 * 3600_000)
  })

  it('05:00 复习 +1 天：次日 04:00，23 小时', () => {
    const due = learningDayDue(new Date(2026, 8, 9, 5, 0), 1)
    expect(due.getDate()).toBe(10)
    expect(due.getHours()).toBe(4)
    expect(due.getTime() - new Date(2026, 8, 9, 5, 0).getTime()).toBe(23 * 3600_000)
  })

  it('+3 天：跨多天落在学习日开始时刻', () => {
    const due = learningDayDue(new Date(2026, 8, 9, 22, 30), 3)
    expect(due.getDate()).toBe(12)
    expect(due.getHours()).toBe(4)
    // 跨月边界同样成立
    const dueNext = learningDayDue(new Date(2026, 8, 29, 23, 0), 3)
    expect(dueNext.getMonth()).toBe(9)
    expect(dueNext.getDate()).toBe(2)
    expect(dueNext.getHours()).toBe(4)
  })

  it('scheduledDays 必须 >=1：0 或负数抛错', () => {
    expect(() => learningDayDue(new Date(2026, 8, 9, 22, 30), 0)).toThrow()
    expect(() => learningDayDue(new Date(2026, 8, 9, 22, 30), -1)).toThrow()
  })
})
