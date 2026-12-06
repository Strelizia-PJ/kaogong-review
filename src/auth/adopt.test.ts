import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { Rating } from 'ts-fsrs'
import { createDb, DEFAULT_USER_ID, type ReviewAppDb } from '../db/db'
import { getCurrentUserId, setCurrentUserId } from '../db/current-user'
import { createKnowledgePoint, createMistakePoint, createSubject, reviewKnowledgePoint } from '../db/repos'
import { adoptLocalData } from './adopt'
import type { KnowledgePoint, MistakePoint, Subject, UserSettings } from '../db/types'

let db: ReviewAppDb
const uid = 'user-abc123'

beforeEach(() => {
  setCurrentUserId(DEFAULT_USER_ID)
  db = createDb(`test-adopt-${Math.random().toString(36).slice(2)}`)
})

describe('current-user', () => {
  it('初始为 local，setCurrentUserId 后生效', () => {
    expect(getCurrentUserId()).toBe('local')
    setCurrentUserId(uid)
    expect(getCurrentUserId()).toBe(uid)
  })
})

describe('adoptLocalData', () => {
  it('local 与已认领混合数据：认领后三表全部变 uid 且 bump updatedAt、逐行进 outbox；review_logs 只改 userId', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: '极限', contentMd: '', tags: [] })
    const mistake = await createMistakePoint(db, { contentMd: '符号写反', tags: [], kpId: kp.id })
    await reviewKnowledgePoint(db, kp.id, Rating.Again)

    // 混入一条已认领的 subject，不应被再次处理
    const claimedAt = new Date(Date.now() - 60_000).toISOString()
    const claimed: Subject = {
      id: 'claimed-subject',
      userId: uid,
      name: '已认领',
      sortOrder: 99,
      desiredRetention: 0.9,
      suspended: false,
      deleted: false,
      createdAt: claimedAt,
      updatedAt: claimedAt,
    }
    await db.subjects.add(claimed)

    const localSubject = (await db.subjects.get(subject.id))!
    const localKp = (await db.knowledge_points.get(kp.id))!
    const localMistake = (await db.mistake_points.get(mistake.id))!
    const logBefore = (await db.review_logs.toArray())[0]
    const outboxBefore = (await db.outbox.toArray()).length

    await adoptLocalData(db, uid)

    // 三表 + 日志的 userId 全部变 uid
    const subjects = await db.subjects.toArray()
    const kps = await db.knowledge_points.toArray()
    const mistakes = await db.mistake_points.toArray()
    expect(subjects.every((s) => s.userId === uid)).toBe(true)
    expect(kps.map((k) => k.userId)).toEqual([uid])
    expect(mistakes.map((m) => m.userId)).toEqual([uid])

    // 前三表 local 行 updatedAt 被 bump，已认领行不动
    expect(Date.parse((await db.subjects.get(subject.id))!.updatedAt)).toBeGreaterThan(
      Date.parse(localSubject.updatedAt),
    )
    expect(Date.parse((await db.knowledge_points.get(kp.id))!.updatedAt)).toBeGreaterThan(
      Date.parse(localKp.updatedAt),
    )
    expect(Date.parse((await db.mistake_points.get(mistake.id))!.updatedAt)).toBeGreaterThan(
      Date.parse(localMistake.updatedAt),
    )
    expect((await db.subjects.get('claimed-subject'))!.updatedAt).toBe(claimedAt)

    // review_logs：userId 变，reviewedAt 原样
    const logAfter = (await db.review_logs.toArray())[0]
    expect(logAfter.userId).toBe(uid)
    expect(logAfter.reviewedAt).toBe(logBefore.reviewedAt)

    // outbox：前三表各 +1 笔（local 行），payload 为认领后的行快照；日志不进 outbox
    const entries = await db.outbox.toArray()
    expect(entries).toHaveLength(outboxBefore + 3)
    const newEntries = entries.slice(outboxBefore)
    expect(newEntries.map((e) => e.table).sort()).toEqual(['knowledge_points', 'mistake_points', 'subjects'])
    for (const entry of newEntries) {
      expect(entry.op).toBe('upsert')
      expect((entry.payload as Subject | KnowledgePoint | MistakePoint).userId).toBe(uid)
    }
    expect(newEntries.find((e) => e.table === 'subjects')?.rowId).toBe(subject.id)
    expect(newEntries.find((e) => e.table === 'knowledge_points')?.rowId).toBe(kp.id)
    expect(newEntries.find((e) => e.table === 'mistake_points')?.rowId).toBe(mistake.id)
  })

  it('user_settings 特殊认领：行 id 改为 uid、旧行删除、outbox rowId=uid', async () => {
    // 模拟旧版遗留：local 名下、随机 uuid 主键的设置行
    const legacy: UserSettings = {
      id: crypto.randomUUID(),
      userId: DEFAULT_USER_ID,
      fsrsWeights: [0.4, 0.6],
      weightsUpdatedAt: '2026-01-01T00:00:00.000Z',
      examDate: '2026-12-27',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    await db.user_settings.add(legacy)

    await adoptLocalData(db, uid)

    // 单行且 id=uid，业务字段原样保留
    const rows = await db.user_settings.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(uid)
    expect(rows[0]!.userId).toBe(uid)
    expect(rows[0]!.fsrsWeights).toEqual([0.4, 0.6])
    expect(rows[0]!.examDate).toBe('2026-12-27')

    // outbox 出现 rowId=uid 的 upsert 条目，payload 为改写后的行快照
    const entries = await db.outbox.toArray()
    const entry = entries.find((e) => e.table === 'user_settings')
    expect(entry).toBeDefined()
    expect(entry!.op).toBe('upsert')
    expect(entry!.rowId).toBe(uid)
    expect((entry!.payload as UserSettings).id).toBe(uid)
    expect((entry!.payload as UserSettings).userId).toBe(uid)
  })

  it('幂等：认领后重复调用不再产生 outbox 或行变化', async () => {
    const subject = await createSubject(db, '英语', 0)
    await createKnowledgePoint(db, { subjectId: subject.id, name: '语法', contentMd: '', tags: [] })

    await adoptLocalData(db, uid)
    const snapshotAfterFirst = await db.outbox.toArray()
    const subjectsAfterFirst = await db.subjects.toArray()

    await adoptLocalData(db, uid)

    expect(await db.outbox.toArray()).toEqual(snapshotAfterFirst)
    expect(await db.subjects.toArray()).toEqual(subjectsAfterFirst)
  })

  it('登录后新写入的行直接带 uid，无需认领', async () => {
    setCurrentUserId(uid)
    const subject = await createSubject(db, '政治', 0)
    expect(subject.userId).toBe(uid)

    // createSubject 本身产生的 outbox 条目之外，adopt 不再新增
    await adoptLocalData(db, uid)
    const entries = await db.outbox.toArray()
    expect(entries).toHaveLength(1)
    expect((entries[0]?.payload as Subject).userId).toBe(uid)
  })
})
