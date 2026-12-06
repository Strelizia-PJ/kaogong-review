import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generatorParameters, type Card } from 'ts-fsrs'
import { Rating, State, createNewCard, reviewCard } from '../fsrs/engine'
import { createDb, type ReviewAppDb } from './db'
import { createKnowledgePoint, createSubject, reviewKnowledgePoint, saveUserSettings, updateSubject } from './repos'
import type { KnowledgePoint, OutboxEntry, ReviewLogRecord } from './types'

let db: ReviewAppDb

beforeEach(() => {
  // 只冻结 Date：创建、复习时刻全部确定，且不影响 IndexedDB 异步设施
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 8, 9, 10, 0, 0))
  db = createDb(`test-review-${Math.random().toString(36).slice(2)}`)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('reviewKnowledgePoint', () => {
  it('Good 评分后：kp.card 推进、due 镜像同步、review_logs +1、outbox +2，单事务', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '极限',
      contentMd: '',
      tags: [],
    })
    expect(kp.card.state).toBe(State.New)

    const reviewAt = new Date(2026, 8, 9, 10, 5, 0)
    const outboxBefore = await db.outbox.count() // 科目 + 知识点创建各 1 笔
    await reviewKnowledgePoint(db, kp.id, Rating.Good, reviewAt)

    const after: KnowledgePoint | undefined = await db.knowledge_points.get(kp.id)
    expect(after).toBeDefined()
    expect(after!.card.state).not.toBe(State.New)
    expect(after!.card.reps).toBe(1)
    expect(after!.due).toBe(after!.card.due.toISOString()) // due 镜像 = card.due
    // due 按学习日边界归一：复习日 9/9 10:05 + scheduled_days 3 天 → 9/12 04:00（而非当晚钟点）
    expect(after!.card.scheduled_days).toBe(3)
    expect(after!.due).toBe(new Date(2026, 8, 12, 4, 0, 0, 0).toISOString())
    expect(after!.updatedAt).toBe(reviewAt.toISOString())

    const logs = await db.review_logs.toArray()
    expect(logs).toHaveLength(1)
    const record = logs[0] as ReviewLogRecord
    expect(record.kpId).toBe(kp.id)
    expect(record.userId).toBe('local')
    expect(record.rating).toBe(Rating.Good)
    expect(record.rating).toBe(3) // 1-4
    expect(record.reviewedAt).toBe(reviewAt.toISOString())
    expect(record.log.rating).toBe(Rating.Good)
    expect(record.log.state).toBe(State.New) // 复习前卡态
    expect(record.log.review instanceof Date).toBe(true)
    expect(record.log.review.toISOString()).toBe(reviewAt.toISOString())

    const entries: OutboxEntry[] = await db.outbox.toArray()
    expect(entries).toHaveLength(outboxBefore + 2) // 复习净增 2 笔：kp 快照 + 新日志
    const kpEntries = entries.filter((entry) => entry.table === 'knowledge_points')
    expect(kpEntries).toHaveLength(2)
    const kpSnapshot = kpEntries.filter((entry) => entry.rowId === kp.id).at(-1)
      ?.payload as KnowledgePoint | undefined
    expect(kpSnapshot?.card.reps).toBe(1) // 快照携带复习后的最新行

    const logEntry = entries.find((entry) => entry.table === 'review_logs')
    expect(logEntry?.rowId).toBe(record.id)
    expect(logEntry?.payload).toEqual<ReviewLogRecord>(record)
  })

  it('不存在的 kpId 抛错且不产生任何写入', async () => {
    await expect(reviewKnowledgePoint(db, 'missing', Rating.Good)).rejects.toThrow()
    expect(await db.knowledge_points.count()).toBe(0)
    expect(await db.review_logs.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('再次复习 reps 继续递增，日志逐条累计', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '极限',
      contentMd: '',
      tags: [],
    })
    await reviewKnowledgePoint(db, kp.id, Rating.Good, new Date(2026, 8, 9, 10, 5, 0))
    await reviewKnowledgePoint(db, kp.id, Rating.Good, new Date(2026, 8, 9, 10, 20, 0))

    const after = await db.knowledge_points.get(kp.id)
    expect(after?.card.reps).toBe(2)
    expect(await db.review_logs.count()).toBe(2)
    expect((await db.outbox.toArray()).filter((entry) => entry.table === 'review_logs')).toHaveLength(2)
  })
})

describe('reviewKnowledgePoint 按科目参数化调度', () => {
  /** 已毕业（Review 态）的同一张卡：同卡同刻对比才能隔离出科目参数的调度差异 */
  function graduatedCard(): Card {
    const t0 = new Date(2026, 8, 1, 10, 0, 0)
    return reviewCard(createNewCard(t0), Rating.Easy, t0).card
  }

  /** 建科目+知识点并把同一张卡克隆进去（同状态卡），返回 kp 行 */
  async function seedWithCard(db: ReviewAppDb, subjectId: string, card: Card): Promise<KnowledgePoint> {
    const kp = await createKnowledgePoint(db, { subjectId, name: 'k', contentMd: '', tags: [] })
    await db.knowledge_points.update(kp.id, { card, due: card.due.toISOString() })
    return (await db.knowledge_points.get(kp.id))!
  }

  it('两个科目 desiredRetention 0.85 vs 0.95：同卡同刻 Good，due 间隔显著不同', async () => {
    const s85 = await createSubject(db, 'r0.85', 0)
    const s95 = await createSubject(db, 'r0.95', 1)
    await updateSubject(db, s85.id, { desiredRetention: 0.85 })
    await updateSubject(db, s95.id, { desiredRetention: 0.95 })

    const card = graduatedCard()
    const kp85 = await seedWithCard(db, s85.id, card)
    const kp95 = await seedWithCard(db, s95.id, card)

    // 复习时刻取卡到期后 1 分钟，两卡完全同刻
    const reviewAt = new Date(card.due.getTime() + 60_000)
    await reviewKnowledgePoint(db, kp85.id, Rating.Good, reviewAt)
    await reviewKnowledgePoint(db, kp95.id, Rating.Good, reviewAt)

    const due85 = (await db.knowledge_points.get(kp85.id))!.card.due.getTime()
    const due95 = (await db.knowledge_points.get(kp95.id))!.card.due.getTime()
    // FSRS 语义：目标保持率越高 → 复习间隔越短、due 越近；
    // 故 0.85 的 due 显著更远（实测约多 58 天），两科目参数确实各自生效
    expect(due85).toBeGreaterThan(due95)
    expect(due85 - due95).toBeGreaterThan(24 * 3600_000)
  })

  it('有/无全局 weights 两种路径：默认权重与无权重等价，自定义权重改变结果', async () => {
    const subject = await createSubject(db, '数学', 0)
    const card = graduatedCard()
    const reviewAt = new Date(card.due.getTime() + 60_000)

    // 无权重：settings 无行 → fsrsWeights null
    const kpPlain = await seedWithCard(db, subject.id, card)
    await reviewKnowledgePoint(db, kpPlain.id, Rating.Good, reviewAt)
    const duePlain = (await db.knowledge_points.get(kpPlain.id))!.card.due.getTime()

    // 库默认权重：与无权重路径完全等价
    await saveUserSettings(db, { fsrsWeights: [...generatorParameters().w] })
    const kpDefaultW = await seedWithCard(db, subject.id, card)
    await reviewKnowledgePoint(db, kpDefaultW.id, Rating.Good, reviewAt)
    const dueDefaultW = (await db.knowledge_points.get(kpDefaultW.id))!.card.due.getTime()
    expect(dueDefaultW).toBe(duePlain)

    // 自定义权重：读取 user_settings 并影响调度
    const tweaked = [...generatorParameters().w]
    tweaked[8] += 0.05
    await saveUserSettings(db, { fsrsWeights: tweaked })
    const kpCustomW = await seedWithCard(db, subject.id, card)
    await reviewKnowledgePoint(db, kpCustomW.id, Rating.Good, reviewAt)
    const dueCustomW = (await db.knowledge_points.get(kpCustomW.id))!.card.due.getTime()
    expect(dueCustomW).not.toBe(duePlain)
  })
})
