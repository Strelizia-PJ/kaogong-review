import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { createDb } from './db'
import type { KnowledgePoint } from './types'

/**
 * Dexie v1 → v2 升级迁移：以 v1 声明建库写入旧形状行，关闭后以 v2 声明重开，
 * 断言 upgrade 回填了新字段的默认值、新表可用。
 */

/** v1 schema（升级前形状），与 createDb 的 version(1) 声明一致 */
function createV1Db(name: string): Dexie {
  const db = new Dexie(name)
  db.version(1).stores({
    subjects: 'id, userId, updatedAt, deleted',
    knowledge_points: 'id, userId, subjectId, due, updatedAt, deleted',
    mistake_points: 'id, userId, kpId, updatedAt, deleted',
    review_logs: 'id, userId, kpId, reviewedAt',
    outbox: '++seq, table, rowId',
    meta: 'key',
  })
  return db
}

/** v3 schema（v4 升级前形状），与 createDb 的 version(3) 声明一致 */
function createV3Db(name: string): Dexie {
  const db = new Dexie(name)
  db.version(3).stores({
    subjects: 'id, userId, updatedAt, deleted',
    knowledge_points: 'id, userId, subjectId, due, updatedAt, deleted',
    mistake_points: 'id, userId, kpId, updatedAt, deleted',
    review_logs: 'id, userId, kpId, reviewedAt',
    outbox: '++seq, table, rowId',
    meta: 'key',
    categories: 'id, userId, subjectId, updatedAt, deleted',
    user_settings: 'id, userId',
    study_records: 'id, userId, dayKey, updatedAt, deleted',
  })
  return db
}

/** v4 schema（v5 升级前形状）：与 v3 相同的 stores，v4 只含 due 归正 upgrade */
function createV4Db(name: string): Dexie {
  const db = new Dexie(name)
  db.version(4).stores({
    subjects: 'id, userId, updatedAt, deleted',
    knowledge_points: 'id, userId, subjectId, due, updatedAt, deleted',
    mistake_points: 'id, userId, kpId, updatedAt, deleted',
    review_logs: 'id, userId, kpId, reviewedAt',
    outbox: '++seq, table, rowId',
    meta: 'key',
    categories: 'id, userId, subjectId, updatedAt, deleted',
    user_settings: 'id, userId',
    study_records: 'id, userId, dayKey, updatedAt, deleted',
  })
  return db
}

describe('Dexie v1 → v2 upgrade', () => {
  it('既有 subjects/knowledge_points 行补齐默认字段，新表可用', async () => {
    const name = `test-migration-${Math.random().toString(36).slice(2)}`

    // v1 建库写入：行没有 v2 新字段
    const v1 = createV1Db(name)
    await v1.open()
    await v1.table('subjects').add({
      id: 's1',
      userId: 'local',
      name: '数学',
      sortOrder: 0,
      deleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    await v1.table('knowledge_points').add({
      id: 'k1',
      userId: 'local',
      subjectId: 's1',
      name: '极限',
      contentMd: '',
      tags: [],
      card: { due: '2026-01-02T00:00:00.000Z', reps: 0, lapses: 0, state: 0 },
      due: '2026-01-02T00:00:00.000Z',
      deleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    v1.close()

    // 以 v2 声明重开：upgrade 回填默认字段
    const v2 = createDb(name)
    await v2.open()

    const subject = await v2.subjects.get('s1')
    expect(subject?.name).toBe('数学')
    expect(subject?.desiredRetention).toBe(0.9)
    expect(subject?.suspended).toBe(false)

    const kp = await v2.knowledge_points.get('k1')
    expect(kp?.name).toBe('极限')
    expect(kp?.categoryId).toBeNull()
    expect(kp?.suspended).toBe(false)
    // v2 不动 due；但 v1→v4 完整升级链上 v4 会按学习日边界归正：本地 01-02 08:00 → 当日 04:00
    expect(kp?.due).toBe(new Date(2026, 0, 2, 4, 0, 0, 0).toISOString())

    // 新表可读写
    expect(await v2.categories.count()).toBe(0)
    expect(await v2.user_settings.count()).toBe(0)
    await v2.categories.add({
      id: 'c1',
      userId: 'local',
      subjectId: 's1',
      name: '极限',
      sortOrder: 0,
      deleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(await v2.categories.count()).toBe(1)

    // v3 新增的 study_records 在老库升级后可用（纯新增表，无 upgrade）
    expect(await v2.study_records.count()).toBe(0)
    await v2.study_records.add({
      id: 'sr1',
      userId: 'local',
      dayKey: '2026-09-09',
      minutes: 45,
      deleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect((await v2.study_records.get('sr1'))!.minutes).toBe(45)

    v2.close()
  })

  it('升级后写入的新行不再被 upgrade 触碰，缺省字段由 repos 落库', async () => {
    const name = `test-migration-fresh-${Math.random().toString(36).slice(2)}`
    const db = createDb(name)
    await db.open()

    // 全新库直接以 v2 打开：新表与索引就绪
    await db.subjects.add({
      id: 's1',
      userId: 'local',
      name: '数学',
      sortOrder: 0,
      desiredRetention: 0.85,
      suspended: true,
      deleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const subject = await db.subjects.get('s1')
    expect(subject?.desiredRetention).toBe(0.85)
    expect(subject?.suspended).toBe(true)
    db.close()
  })
})

describe('Dexie v3 → v4 upgrade（学习日边界归正）', () => {
  it('存量 due 22:30 归正为同日 04:00，card.due 同步，outbox 写 1 笔，updatedAt 不动；已是 04:00 的行跳过', async () => {
    const name = `test-migration-v4-${Math.random().toString(36).slice(2)}`
    const updatedAt = '2026-08-01T00:00:00.000Z'
    const dueBefore = new Date(2026, 8, 9, 22, 30) // 深夜到期：待归正
    const dueBoundary = new Date(2026, 8, 8, 4, 0, 0, 0) // 已在 04:00 边界：应跳过

    const v3 = createV3Db(name)
    await v3.open()
    await v3.table('subjects').add({
      id: 's1',
      userId: 'local',
      name: '数学',
      sortOrder: 0,
      desiredRetention: 0.9,
      suspended: false,
      deleted: false,
      createdAt: updatedAt,
      updatedAt,
    })
    const mkKp = (id: string, cardDue: Date): Record<string, unknown> => ({
      id,
      userId: 'local',
      subjectId: 's1',
      categoryId: null,
      name: id,
      contentMd: '',
      tags: [],
      suspended: false,
      deleted: false,
      card: {
        due: cardDue,
        stability: 3,
        difficulty: 5.5,
        elapsed_days: 1,
        scheduled_days: 1,
        learning_steps: 0,
        reps: 2,
        lapses: 0,
        state: 2,
      },
      due: cardDue.toISOString(),
      createdAt: updatedAt,
      updatedAt,
    })
    await v3.table('knowledge_points').add(mkKp('k1', dueBefore))
    await v3.table('knowledge_points').add(mkKp('k2', dueBoundary))
    v3.close()

    // 以 v4 声明重开：升级事务归正 due 并写 outbox 快照
    const v4 = createDb(name)
    await v4.open()

    const expected = new Date(2026, 8, 9, 4, 0, 0, 0) // 同一本地日的 04:00
    const k1 = await v4.knowledge_points.get('k1')
    expect(k1?.due).toBe(expected.toISOString())
    expect(k1?.card.due).toBeInstanceOf(Date)
    expect(k1?.card.due).toEqual(expected) // card 内 due 与镜像同步归一
    expect(k1?.updatedAt).toBe(updatedAt) // updatedAt 不动（LWW 语义）

    // 已是 04:00 的行原样保留（幂等跳过）
    const k2 = await v4.knowledge_points.get('k2')
    expect(k2?.due).toBe(dueBoundary.toISOString())

    // 只有值实际变化的行写 outbox：恰好 1 笔，payload 为整行归正快照
    const entries = await v4.outbox.toArray()
    expect(entries).toHaveLength(1)
    expect(entries[0]?.table).toBe('knowledge_points')
    expect(entries[0]?.op).toBe('upsert')
    expect(entries[0]?.rowId).toBe('k1')
    expect((entries[0]?.payload as KnowledgePoint).due).toBe(expected.toISOString())
    expect((entries[0]?.payload as KnowledgePoint).updatedAt).toBe(updatedAt)
    v4.close()

    // 幂等性：已归正库再打开不再变化（upgrade 只在版本前进时执行一次）
    const again = createDb(name)
    await again.open()
    expect((await again.knowledge_points.get('k1'))?.due).toBe(expected.toISOString())
    expect(await again.outbox.count()).toBe(1)
    again.close()
  })
})

describe('Dexie v4 → v5 upgrade（user_settings 主键统一为 userId）', () => {
  it('id ≠ userId 的行改写为 id=userId 并删旧行，outbox 条目同步改写；已合规行不动，重开不变', async () => {
    const name = `test-migration-v5-${Math.random().toString(36).slice(2)}`
    const updatedAt = '2026-08-01T00:00:00.000Z'
    const legacyId = '2b5c1a67-9a2e-4f3a-8d05-6f2f6a5f1a99' // 旧版首建的随机 uuid 主键

    const v4 = createV4Db(name)
    await v4.open()
    await v4.table('user_settings').bulkAdd([
      {
        id: legacyId,
        userId: 'local',
        fsrsWeights: [0.4, 0.6],
        weightsUpdatedAt: updatedAt,
        examDate: '2026-12-27',
        createdAt: updatedAt,
        updatedAt,
      },
      // 已合规行（id === userId）：upgrade 不应触碰
      {
        id: 'user-abc',
        userId: 'user-abc',
        fsrsWeights: null,
        weightsUpdatedAt: null,
        examDate: null,
        createdAt: updatedAt,
        updatedAt,
      },
    ])
    await v4.table('outbox').bulkAdd([
      {
        table: 'user_settings',
        op: 'upsert',
        rowId: legacyId,
        payload: { id: legacyId, userId: 'local', fsrsWeights: [0.4, 0.6], updatedAt },
      },
      { table: 'user_settings', op: 'upsert', rowId: 'user-abc', payload: { id: 'user-abc', userId: 'user-abc' } },
      { table: 'subjects', op: 'upsert', rowId: 's1', payload: { id: 's1', userId: 'local' } }, // 控制组：其他表不动
    ])
    v4.close()

    // 以 v5 声明重开：upgrade 改写主键并同步 outbox
    const v5 = createDb(name)
    await v5.open()

    // 遗留行变为 id=local，业务字段与 updatedAt（LWW）不动，旧行删除
    const rows = await v5.user_settings.toArray()
    expect(rows.map((row) => `${row.id}:${row.userId}`).sort()).toEqual(['local:local', 'user-abc:user-abc'])
    const migrated = await v5.user_settings.get('local')
    expect(migrated!.fsrsWeights).toEqual([0.4, 0.6])
    expect(migrated!.examDate).toBe('2026-12-27')
    expect(migrated!.updatedAt).toBe(updatedAt)
    expect(await v5.user_settings.get(legacyId)).toBeUndefined()

    // outbox：指向旧 id 的条目改写为新 id（rowId 与 payload.id），其余条目原样，总数不变
    const entries = await v5.outbox.toArray()
    expect(entries).toHaveLength(3)
    const legacyEntry = entries.find((entry) => entry.rowId === 'local')
    expect(legacyEntry?.table).toBe('user_settings')
    expect((legacyEntry!.payload as { id: string; updatedAt: string }).id).toBe('local')
    expect((legacyEntry!.payload as { id: string; updatedAt: string }).updatedAt).toBe(updatedAt)
    expect(entries.find((entry) => entry.rowId === legacyId)).toBeUndefined()
    const untouchedEntry = entries.find((entry) => entry.table === 'user_settings' && entry.rowId === 'user-abc')
    expect((untouchedEntry!.payload as { id: string }).id).toBe('user-abc')
    expect(entries.find((entry) => entry.table === 'subjects')?.rowId).toBe('s1')

    // 幂等性：重开（不重跑 upgrade）后状态与首次升级结果完全一致
    const snapshot = await v5.user_settings.toArray()
    v5.close()
    const again = createDb(name)
    await again.open()
    expect(await again.user_settings.toArray()).toEqual(snapshot)
    expect(await again.outbox.count()).toBe(3)
    again.close()
  })
})

describe('Dexie v5 → v6 upgrade', () => {
  it('回补游标与孤立设置队列，支持 receivedAt 索引，重开不重复改写', async () => {
    const name = `migration-v6-${crypto.randomUUID()}`
    const old = new Dexie(name)
    old.version(5).stores({
      subjects: 'id, userId, updatedAt, deleted',
      knowledge_points: 'id, userId, subjectId, due, updatedAt, deleted',
      mistake_points: 'id, userId, kpId, updatedAt, deleted',
      review_logs: 'id, userId, kpId, reviewedAt',
      outbox: '++seq, table, rowId', meta: 'key', categories: 'id, userId, subjectId, updatedAt, deleted',
      user_settings: 'id, userId', study_records: 'id, userId, dayKey, updatedAt, deleted',
    })
    await old.table('meta').bulkAdd([{ key: 'sync_cursor_review_logs', value: '2099-01-01T00:00:00Z' }, { key: 'other', value: 'keep' }])
    await old.table('outbox').add({ table: 'user_settings', op: 'upsert', rowId: 'obsolete', payload: { id: 'obsolete', userId: 'u1' } })
    old.close()
    const upgraded = createDb(name)
    await upgraded.open()
    expect(await upgraded.meta.get('sync_cursor_review_logs')).toBeUndefined()
    expect((await upgraded.meta.get('other'))!.value).toBe('keep')
    expect((await upgraded.outbox.toArray())[0]).toMatchObject({ rowId: 'u1', payload: { id: 'u1', userId: 'u1' } })
    expect(await upgraded.review_logs.where('receivedAt').above('1970').count()).toBe(0)
    const snapshot = await upgraded.outbox.toArray()
    upgraded.close()
    const again = createDb(name)
    expect(await again.outbox.toArray()).toEqual(snapshot)
    await again.delete()
  })
})
