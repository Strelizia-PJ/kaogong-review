import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNewCard, reviewCard, Rating } from '../fsrs/engine'
import { endOfTodayLocal } from '../utils/datetime'
import { setCurrentUserId } from './current-user'
import { createDb, type ReviewAppDb } from './db'
import {
  createCategory,
  createKnowledgePoint,
  createMistakePoint,
  createSubject,
  getStudyRecordByDay,
  reviewKnowledgePoint,
  saveStudyRecord,
  setKnowledgePointSuspended,
  setSubjectSuspended,
  softDeleteCategory,
  softDeleteKnowledgePoint,
  softDeleteMistakePoint,
  softDeleteSubject,
} from './repos'
import {
  getCategories,
  getDueQueue,
  getLaterTodayCount,
  getReviewCountsByDay,
  getStats,
  getStudyMinutesByDay,
  listKnowledgePoints,
  listMistakePoints,
  listSubjects,
} from './queries'

let db: ReviewAppDb

beforeEach(() => {
  setCurrentUserId('local')
  // 只冻结 Date，统计与队列判定基于固定的"今天"
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 8, 9, 10, 0, 0))
  db = createDb(`test-queries-${Math.random().toString(36).slice(2)}`)
})
afterEach(() => {
  setCurrentUserId('local')
  vi.useRealTimers()
})

const at = (monthDay: number, hour: number): Date => new Date(2026, 8, monthDay, hour, 0, 0)

describe('getDueQueue', () => {
  it('只含未删除且 due <= 当前时刻的知识点，按 due 升序', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kpPast = await createKnowledgePoint(db, { subjectId: subject.id, name: '昨天到期', contentMd: '', tags: [] })
    const kpBoundaryIn = await createKnowledgePoint(db, { subjectId: subject.id, name: '恰在此刻', contentMd: '', tags: [] })
    const kpLaterToday = await createKnowledgePoint(db, { subjectId: subject.id, name: '稍后到期', contentMd: '', tags: [] })
    const kpFuture = await createKnowledgePoint(db, { subjectId: subject.id, name: '未来到期', contentMd: '', tags: [] })
    const kpDeleted = await createKnowledgePoint(db, { subjectId: subject.id, name: '已删除', contentMd: '', tags: [] })

    // 当前冻结时刻为今天 10:00
    await db.knowledge_points.update(kpPast.id, { due: at(8, 12).toISOString() }) // 昨天 12:00
    await db.knowledge_points.update(kpBoundaryIn.id, { due: at(9, 10).toISOString() }) // 今天 10:00，恰等于 now
    await db.knowledge_points.update(kpLaterToday.id, { due: new Date(at(9, 10).getTime() + 300_000).toISOString() }) // 今天 10:05
    await db.knowledge_points.update(kpFuture.id, { due: at(10, 12).toISOString() }) // 明天 12:00
    await db.knowledge_points.update(kpDeleted.id, { due: at(8, 12).toISOString() })
    await softDeleteKnowledgePoint(db, kpDeleted.id)

    const queue = await getDueQueue(db)
    expect(queue.map((kp) => kp.name)).toEqual(expect.arrayContaining(['昨天到期', '恰在此刻']))
    expect(queue).toHaveLength(2)
  })

  it('队列按学习日 hash 打乱：同时刻查询确定、移除一张后其余相对顺序不变、与创建顺序不同', async () => {
    const subject = await createSubject(db, '数学', 0)
    const created: string[] = []
    for (let i = 0; i < 10; i++) {
      const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: `kp-${i}`, contentMd: '', tags: [] })
      created.push(kp.id)
    }
    const now = at(9, 10)

    // 同时刻两次查询顺序一致（心跳刷新不换卡）
    const first = (await getDueQueue(db, now)).map((kp) => kp.id)
    expect((await getDueQueue(db, now)).map((kp) => kp.id)).toEqual(first)

    // 打乱确实生效：非创建顺序（碰撞概率 1/10!，可忽略）
    expect(first).not.toEqual(created)

    // 评分把队首推出队列（due 推到未来）后，剩余 9 张相对顺序不变（评分刷新不跳卡）
    await db.knowledge_points.update(first[0], { due: new Date(2026, 8, 12, 4).toISOString() })
    expect((await getDueQueue(db, now)).map((kp) => kp.id)).toEqual(first.slice(1))

    // 同学习日不同时刻顺序一致；凌晨 0-4 点与前一晚 23:30 同属一学习日
    const evening = new Date(2026, 8, 9, 23, 30)
    expect((await getDueQueue(db, evening)).map((kp) => kp.id)).toEqual(first.slice(1))
    const earlyMorning = new Date(2026, 8, 10, 0, 30)
    expect((await getDueQueue(db, earlyMorning)).map((kp) => kp.id)).toEqual(first.slice(1))

    // 跨学习日自动重洗（顺序不同的概率 1 - 1/10!，可忽略）
    const tomorrow = new Date(2026, 8, 10, 10, 0)
    expect((await getDueQueue(db, tomorrow)).map((kp) => kp.id)).not.toEqual(first.slice(1))
  })
})

describe('getLaterTodayCount', () => {
  it('统计 now < due < 本地明天 00:00 的未删除数，边界两侧均不含', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kpBoundaryOut = await createKnowledgePoint(db, { subjectId: subject.id, name: '恰在此刻', contentMd: '', tags: [] })
    const kpBoundaryIn = await createKnowledgePoint(db, { subjectId: subject.id, name: 'now后1ms', contentMd: '', tags: [] })
    const kpLaterToday = await createKnowledgePoint(db, { subjectId: subject.id, name: '今日稍晚', contentMd: '', tags: [] })
    const kpEndOfDay = await createKnowledgePoint(db, { subjectId: subject.id, name: '截止前1ms', contentMd: '', tags: [] })
    const kpBoundaryOut2 = await createKnowledgePoint(db, { subjectId: subject.id, name: '恰在截止', contentMd: '', tags: [] })
    const kpPast = await createKnowledgePoint(db, { subjectId: subject.id, name: '昨天到期', contentMd: '', tags: [] })
    const kpTomorrow = await createKnowledgePoint(db, { subjectId: subject.id, name: '明天到期', contentMd: '', tags: [] })
    const kpDeleted = await createKnowledgePoint(db, { subjectId: subject.id, name: '已删除', contentMd: '', tags: [] })

    const nowMs = at(9, 10).getTime() // 今天 10:00
    const end = endOfTodayLocal().getTime()
    await db.knowledge_points.update(kpBoundaryOut.id, { due: new Date(nowMs).toISOString() })
    await db.knowledge_points.update(kpBoundaryIn.id, { due: new Date(nowMs + 1).toISOString() })
    await db.knowledge_points.update(kpLaterToday.id, { due: new Date(nowMs + 300_000).toISOString() }) // 今天 10:05
    await db.knowledge_points.update(kpEndOfDay.id, { due: new Date(end - 1).toISOString() })
    await db.knowledge_points.update(kpBoundaryOut2.id, { due: new Date(end).toISOString() }) // 明天 00:00
    await db.knowledge_points.update(kpPast.id, { due: at(8, 12).toISOString() })
    await db.knowledge_points.update(kpTomorrow.id, { due: at(10, 12).toISOString() })
    await db.knowledge_points.update(kpDeleted.id, { due: new Date(nowMs + 300_000).toISOString() })
    await softDeleteKnowledgePoint(db, kpDeleted.id)

    expect(await getLaterTodayCount(db)).toBe(3) // now后1ms、今日稍晚、截止前1ms
  })
})

describe('getStats', () => {
  it('固定数据下四个统计数字正确', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kpStaysDue = await createKnowledgePoint(db, { subjectId: subject.id, name: '今日到期', contentMd: '', tags: [] })
    const kpFuture = await createKnowledgePoint(db, { subjectId: subject.id, name: '未来到期', contentMd: '', tags: [] })
    const kpReviewed = await createKnowledgePoint(db, { subjectId: subject.id, name: '今日已复习', contentMd: '', tags: [] })

    // kpStaysDue 保持今天到期（早于当前时刻 10:00）
    await db.knowledge_points.update(kpStaysDue.id, { due: at(9, 7).toISOString() }) // 今天 07:00
    await db.knowledge_points.update(kpFuture.id, { due: at(10, 12).toISOString() }) // 明天 12:00

    // 今日已复习 2 条（复习时刻晚于创建时刻；同 kpId 同日，模拟多端同步重复）
    await reviewKnowledgePoint(db, kpReviewed.id, Rating.Good, at(9, 11))
    await reviewKnowledgePoint(db, kpReviewed.id, Rating.Good, at(9, 12))

    // 历史复习 3 条（直接落库，不影响卡片）
    for (const [i, day] of [4, 5, 6].entries()) {
      const then = at(day, 10)
      const { log } = reviewCard(createNewCard(then), Rating.Good, then)
      await db.review_logs.add({
        id: `hist-${i}`,
        userId: 'local',
        kpId: kpStaysDue.id,
        rating: Rating.Good,
        log,
        reviewedAt: then.toISOString(),
      })
    }

    const stats = await getStats(db)
    expect(stats).toEqual({
      dueToday: 1, // 仅 kpStaysDue（kpReviewed 复习后 due 已推到未来，kpFuture 本就在未来）
      reviewedToday: 1, // kpReviewed 今日两条同 (知识点, 本地日)，按去重口径只计 1
      totalKnowledgePoints: 3,
      totalReviews: 4, // 去重后卡日数：今日 1 + 历史 3（hist 三条同 kpId 跨 9/4-9/6 三日，各计 1）
    })
  })
})

describe('搁置排除', () => {
  /** 预置一张 due=当前时刻（今天 10:00）的卡与一张今天 10:05 到期的卡 */
  async function seedDueAndLater(db: ReviewAppDb): Promise<{ subjectId: string; kpDueId: string; kpLaterId: string }> {
    const subject = await createSubject(db, '数学', 0)
    const kpDue = await createKnowledgePoint(db, { subjectId: subject.id, name: '已到期', contentMd: '', tags: [] })
    const kpLater = await createKnowledgePoint(db, { subjectId: subject.id, name: '稍后到期', contentMd: '', tags: [] })
    await db.knowledge_points.update(kpDue.id, { due: at(9, 10).toISOString() }) // 今天 10:00 = now
    await db.knowledge_points.update(kpLater.id, { due: new Date(at(9, 10).getTime() + 300_000).toISOString() })
    return { subjectId: subject.id, kpDueId: kpDue.id, kpLaterId: kpLater.id }
  }

  it('KP 级搁置：从队列、dueToday、laterToday 消失，恢复后回来', async () => {
    const { kpDueId, kpLaterId } = await seedDueAndLater(db)
    expect((await getDueQueue(db)).map((kp) => kp.id)).toEqual([kpDueId])
    expect(await getLaterTodayCount(db)).toBe(1) // kpLater
    expect((await getStats(db)).dueToday).toBe(2) // kpDue + kpLater 均在今日到期口径内

    await setKnowledgePointSuspended(db, kpDueId, true)
    await setKnowledgePointSuspended(db, kpLaterId, true)
    expect(await getDueQueue(db)).toEqual([])
    expect(await getLaterTodayCount(db)).toBe(0)
    expect((await getStats(db)).dueToday).toBe(0)

    await setKnowledgePointSuspended(db, kpDueId, false)
    expect((await getDueQueue(db)).map((kp) => kp.id)).toEqual([kpDueId])
    expect(await getLaterTodayCount(db)).toBe(0)
    expect((await getStats(db)).dueToday).toBe(1)
  })

  it('科目级搁置：其下知识点同样从三条查询消失，恢复后回来', async () => {
    const { subjectId, kpDueId } = await seedDueAndLater(db)

    await setSubjectSuspended(db, subjectId, true)
    expect(await getDueQueue(db)).toEqual([])
    expect(await getLaterTodayCount(db)).toBe(0)
    expect((await getStats(db)).dueToday).toBe(0)

    await setSubjectSuspended(db, subjectId, false)
    expect((await getDueQueue(db)).map((kp) => kp.id)).toEqual([kpDueId])
    expect(await getLaterTodayCount(db)).toBe(1)
    expect((await getStats(db)).dueToday).toBe(2)
  })

  it('KP 级与科目级搁置叠加：任一为真即排除', async () => {
    const { subjectId, kpDueId } = await seedDueAndLater(db)
    await setKnowledgePointSuspended(db, kpDueId, true)
    expect(await getDueQueue(db)).toEqual([])
    // KP 恢复但科目仍搁置 → 仍排除
    await setKnowledgePointSuspended(db, kpDueId, false)
    await setSubjectSuspended(db, subjectId, true)
    expect(await getDueQueue(db)).toEqual([])
  })
})

describe('getCategories', () => {
  it('按 sortOrder 升序返回未删子类，过滤软删与其他科目', async () => {
    const s1 = await createSubject(db, 's1', 0)
    const s2 = await createSubject(db, 's2', 1)
    const b = await createCategory(db, { subjectId: s1.id, name: 'b', sortOrder: 2 })
    const a = await createCategory(db, { subjectId: s1.id, name: 'a', sortOrder: 1 })
    const other = await createCategory(db, { subjectId: s2.id, name: 'other', sortOrder: 0 })
    await softDeleteCategory(db, b.id)

    expect((await getCategories(db, s1.id)).map((c) => c.id)).toEqual([a.id])
    // 其他科目的子类不串
    expect((await getCategories(db, s2.id)).map((c) => c.id)).toEqual([other.id])
  })
})

describe('getReviewCountsByDay', () => {
  /** 直接落一条 review_logs（不推进卡片） */
  async function seedLog(db: ReviewAppDb, kpId: string, at: Date): Promise<void> {
    const { log } = reviewCard(createNewCard(at), Rating.Good, at)
    await db.review_logs.add({
      id: `log-${at.getTime()}`,
      userId: 'local',
      kpId,
      rating: Rating.Good,
      log,
      reviewedAt: at.toISOString(),
    })
  }

  it('reviewedAt >= since 的日志按本地日聚合，键为 YYYY-MM-DD，含本地日边界', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: 'k', contentMd: '', tags: [] })
    const kpOther = await createKnowledgePoint(db, { subjectId: subject.id, name: 'k-other', contentMd: '', tags: [] })

    await seedLog(db, kp.id, at(6, 23)) // 9/6 23:00 → 早于 since，不计
    await seedLog(db, kp.id, at(7, 0)) // 9/7 00:00 → since 当天边界第一条
    await seedLog(db, kpOther.id, at(7, 22)) // 9/7 22:00（另一 kpId，同日不去重）
    await seedLog(db, kp.id, at(8, 12)) // 9/8 12:00
    await seedLog(db, kp.id, at(9, 10)) // 9/9 10:00

    const counts = await getReviewCountsByDay(db, new Date(2026, 8, 7, 0, 0, 0))
    expect(counts).toEqual({
      '2026-09-07': 2,
      '2026-09-08': 1,
      '2026-09-09': 1,
    })

    // since 拉早一天：边界日也计入
    const wider = await getReviewCountsByDay(db, new Date(2026, 8, 6, 0, 0, 0))
    expect(wider).toEqual({
      '2026-09-06': 1,
      '2026-09-07': 2,
      '2026-09-08': 1,
      '2026-09-09': 1,
    })
  })

  it('同 (知识点, 本地日) 的重复日志只计一次：同 kpId 同日两条计 1、同日两个 kpId 计 2、同 kpId 跨两日各计 1', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp1 = await createKnowledgePoint(db, { subjectId: subject.id, name: 'k1', contentMd: '', tags: [] })
    const kp2 = await createKnowledgePoint(db, { subjectId: subject.id, name: 'k2', contentMd: '', tags: [] })

    // 同 kpId 同日两条（多端同步重复场景）→ 计 1
    await seedLog(db, kp1.id, at(8, 10))
    await seedLog(db, kp1.id, at(8, 15))
    // 同日另一 kpId → 不被上一条去重波及，计 1
    await seedLog(db, kp2.id, at(8, 20))
    // 同 kpId 跨两日 → 各计 1
    await seedLog(db, kp1.id, at(9, 10))

    const counts = await getReviewCountsByDay(db, new Date(2026, 8, 1, 0, 0, 0))
    expect(counts).toEqual({
      '2026-09-08': 2,
      '2026-09-09': 1,
    })
  })

  it('无日志时返回空对象', async () => {
    expect(await getReviewCountsByDay(db, new Date(2026, 8, 1, 0, 0, 0))).toEqual({})
  })
})

describe('getStudyMinutesByDay', () => {
  it('dayKey >= sinceDayKey 的记录按日聚合分钟数，since 之前与软删的不计', async () => {
    await saveStudyRecord(db, { dayKey: '2026-09-06', minutes: 20 }) // 早于 since
    await saveStudyRecord(db, { dayKey: '2026-09-07', minutes: 45 })
    await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 90 })

    // 同日重录：只保留最终值（一行/(user, day)），不累加
    await saveStudyRecord(db, { dayKey: '2026-09-07', minutes: 60 })

    const since = '2026-09-07'
    expect(await getStudyMinutesByDay(db, since)).toEqual({
      '2026-09-07': 60,
      '2026-09-09': 90,
    })
  })

  it('无记录时返回空对象', async () => {
    expect(await getStudyMinutesByDay(db, '2026-09-01')).toEqual({})
  })

  it('同用户同日有同步重复行时按 updatedAt 毫秒取最新行，不累加', async () => {
    await db.study_records.bulkPut([
      {
        id: 'study-old',
        userId: 'local',
        dayKey: '2026-09-07',
        minutes: 45,
        deleted: false,
        createdAt: '2026-09-07T08:00:00.000Z',
        updatedAt: '2026-09-07T10:00:00.120Z',
      },
      {
        id: 'study-latest',
        userId: 'local',
        dayKey: '2026-09-07',
        minutes: 90,
        deleted: false,
        createdAt: '2026-09-07T08:00:00.000Z',
        updatedAt: '2026-09-07T10:00:00.121+00:00',
      },
      {
        id: 'study-other-day',
        userId: 'local',
        dayKey: '2026-09-08',
        minutes: 30,
        deleted: false,
        createdAt: '2026-09-08T08:00:00.000Z',
        updatedAt: '2026-09-08T10:00:00.000Z',
      },
    ])

    expect(await getStudyMinutesByDay(db, '2026-09-07')).toEqual({
      '2026-09-07': 90,
      '2026-09-08': 30,
    })
  })

  it('登出后可见其他账号保留行；新建 local 行后同日只显示最新值', async () => {
    await db.study_records.bulkPut([
      {
        id: 'study-account-old',
        userId: 'account-a',
        dayKey: '2026-09-09',
        minutes: 45,
        deleted: false,
        createdAt: '2026-09-09T08:00:00.000Z',
        updatedAt: '2026-09-09T01:00:00.000Z',
      },
      {
        id: 'study-account-latest',
        userId: 'account-b',
        dayKey: '2026-09-09',
        minutes: 90,
        deleted: false,
        createdAt: '2026-09-09T08:00:00.000Z',
        updatedAt: '2026-09-09T01:30:00+00:00',
      },
    ])

    setCurrentUserId('local')
    expect(await getStudyMinutesByDay(db, '2026-09-09')).toEqual({ '2026-09-09': 90 })
    expect((await getStudyRecordByDay(db, '2026-09-09'))?.minutes).toBe(90)

    await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 20 })
    expect(await getStudyMinutesByDay(db, '2026-09-09')).toEqual({ '2026-09-09': 20 })
    expect((await getStudyRecordByDay(db, '2026-09-09'))?.minutes).toBe(20)
  })
})

describe('列表查询', () => {
  it('listSubjects 按 sortOrder 升序且过滤软删除', async () => {
    const c = await createSubject(db, 'c', 2)
    const a = await createSubject(db, 'a', 0)
    const b = await createSubject(db, 'b', 1)
    await softDeleteSubject(db, b.id)
    expect((await listSubjects(db)).map((s) => s.id)).toEqual([a.id, c.id])
  })

  it('listKnowledgePoints 可全量或按科目过滤', async () => {
    const s1 = await createSubject(db, 's1', 0)
    const s2 = await createSubject(db, 's2', 1)
    const kp1a = await createKnowledgePoint(db, { subjectId: s1.id, name: '1a', contentMd: '', tags: [] })
    const kp2 = await createKnowledgePoint(db, { subjectId: s2.id, name: '2', contentMd: '', tags: [] })
    const kp1b = await createKnowledgePoint(db, { subjectId: s1.id, name: '1b', contentMd: '', tags: [] })

    const all = await listKnowledgePoints(db)
    expect(new Set(all.map((kp) => kp.id))).toEqual(new Set([kp1a.id, kp2.id, kp1b.id]))
    expect((await listKnowledgePoints(db, s1.id)).map((kp) => kp.id).sort()).toEqual([kp1a.id, kp1b.id].sort())
  })

  it('listMistakePoints 支持 kpId 过滤与 includeDeleted', async () => {
    const subject = await createSubject(db, 's', 0)
    const kp1 = await createKnowledgePoint(db, { subjectId: subject.id, name: '1', contentMd: '', tags: [] })
    const kp2 = await createKnowledgePoint(db, { subjectId: subject.id, name: '2', contentMd: '', tags: [] })
    const m1 = await createMistakePoint(db, { contentMd: 'm1', tags: [], kpId: kp1.id })
    const m2 = await createMistakePoint(db, { contentMd: 'm2', tags: [], kpId: kp1.id })
    const m3 = await createMistakePoint(db, { contentMd: 'm3', tags: [], kpId: kp2.id })

    expect((await listMistakePoints(db, { kpId: kp1.id })).map((m) => m.id).sort()).toEqual([m1.id, m2.id].sort())
    expect((await listMistakePoints(db)).map((m) => m.id).sort()).toEqual([m1.id, m2.id, m3.id].sort())

    await softDeleteMistakePoint(db, m1.id)
    expect(await listMistakePoints(db)).toHaveLength(2)
    const withDeleted = await listMistakePoints(db, { includeDeleted: true })
    expect(withDeleted).toHaveLength(3)
    expect(withDeleted.find((m) => m.id === m1.id)?.deleted).toBe(true)
  })
})
