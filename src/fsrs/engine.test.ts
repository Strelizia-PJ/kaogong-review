import { generatorParameters } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { Rating, State, createFsrs, createNewCard, reviewCard } from './engine'

describe('fsrs/engine', () => {
  const now = new Date(2026, 8, 9, 12, 0, 0)

  it('新卡 Good 评分后离开 New 态，due 晚于 now', () => {
    const card = createNewCard(now)
    expect(card.state).toBe(State.New)
    const { card: next, log } = reviewCard(card, Rating.Good, now)
    expect(next.state).not.toBe(State.New)
    expect(next.due.getTime()).toBeGreaterThan(now.getTime())
    expect(log.rating).toBe(Rating.Good)
  })

  it('短期学习步骤已关闭：新卡 Good 后 due 至少是明天 00:00（一天一复习）', () => {
    const scheduler = createFsrs(0.9, null)
    const { card: next } = reviewCard(createNewCard(now), Rating.Good, now, scheduler)
    const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    expect(next.due.getTime()).toBeGreaterThanOrEqual(tomorrowStart.getTime())
  })

  it('Review 态卡 Again 评分后 lapses +1', () => {
    const base = createNewCard(now)
    // Easy 使新卡直接毕业进入 Review 态
    const graduated = reviewCard(base, Rating.Easy, now).card
    expect(graduated.state).toBe(State.Review)
    expect(graduated.lapses).toBe(0)

    const reviewAt = new Date(graduated.due.getTime() + 60_000)
    const lapsed = reviewCard(graduated, Rating.Again, reviewAt).card
    expect(lapsed.lapses).toBe(graduated.lapses + 1)
  })

  it('同一张新卡同日四档评分：Easy 的 due 最远，Again 最近', () => {
    const dueOf = (rating: Rating) => reviewCard(createNewCard(now), rating, now).card.due.getTime()
    const again = dueOf(Rating.Again)
    const hard = dueOf(Rating.Hard)
    const good = dueOf(Rating.Good)
    const easy = dueOf(Rating.Easy)
    expect(easy).toBeGreaterThan(good)
    expect(good).toBeGreaterThan(hard)
    expect(hard).toBeGreaterThan(again)
  })

  it('card 字段完整且 reps 递增，log 字段完整', () => {
    const card = createNewCard(now)
    expect(card.reps).toBe(0)
    expect(card.lapses).toBe(0)

    const { card: next, log } = reviewCard(card, Rating.Good, now)
    expect(next.reps).toBe(1)
    for (const key of [
      'due',
      'stability',
      'difficulty',
      'elapsed_days',
      'scheduled_days',
      'learning_steps',
      'reps',
      'lapses',
      'state',
    ] as const) {
      expect(key in next).toBe(true)
    }
    for (const key of [
      'rating',
      'state',
      'due',
      'stability',
      'difficulty',
      'elapsed_days',
      'last_elapsed_days',
      'scheduled_days',
      'learning_steps',
      'review',
    ] as const) {
      expect(key in log).toBe(true)
    }
  })

  it('Rating.Manual 不是有效评分，直接抛错', () => {
    const card = createNewCard(now)
    expect(() => reviewCard(card, Rating.Manual, now)).toThrow()
  })
})

describe('createFsrs 按参数调度', () => {
  // 已毕业（Review 态）的基础卡：短期步骤已关闭，New 卡首评也直接进入多天间隔，
  // 用同一张卡同刻对比才能隔离出 desiredRetention/weights 的调度差异
  const t0 = new Date(2026, 8, 1, 12, 0, 0)
  const baseCard = reviewCard(createNewCard(t0), Rating.Easy, t0).card
  const reviewAt = new Date(baseCard.due.getTime() + 60_000)

  it('同一张卡同刻 Good：desiredRetention 越低 due 越远（FSRS 语义：高保持率=更短间隔更早复习）', () => {
    const dueOf = (retention: number) =>
      reviewCard(baseCard, Rating.Good, reviewAt, createFsrs(retention, null)).card.due.getTime()
    const low = dueOf(0.85)
    const high = dueOf(0.95)
    // 目标保持率越高 → 间隔越短、due 越近；0.85 的 due 显著更远
    expect(low).toBeGreaterThan(high)
    expect(low - high).toBeGreaterThan(24 * 3600_000)
  })

  it('weights 路径：库默认权重与不传等价，自定义权重改变结果', () => {
    const defaultW = [...generatorParameters().w]
    const plain = reviewCard(baseCard, Rating.Good, reviewAt, createFsrs(0.9, null)).card.due.getTime()
    const withDefault = reviewCard(baseCard, Rating.Good, reviewAt, createFsrs(0.9, defaultW)).card.due.getTime()
    expect(withDefault).toBe(plain)

    const tweaked = [...defaultW]
    tweaked[8] += 0.05
    const custom = reviewCard(baseCard, Rating.Good, reviewAt, createFsrs(0.9, tweaked)).card.due.getTime()
    expect(custom).not.toBe(plain)
  })

  it('不传实例时 reviewCard 用库默认调度（现有签名兼容）', () => {
    const legacy = reviewCard(baseCard, Rating.Good, reviewAt).card.due.getTime()
    const defaulted = reviewCard(baseCard, Rating.Good, reviewAt, createFsrs(0.9, null)).card.due.getTime()
    expect(legacy).toBe(defaulted)
  })
})
