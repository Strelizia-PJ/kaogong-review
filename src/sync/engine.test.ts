import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type ReviewAppDb } from '../db/db'
import {
  createKnowledgePoint,
  createMistakePoint,
  createSubject,
  renameSubject,
  saveUserSettings,
} from '../db/repos'
import type { SyncBackend } from './backend'
import { syncAll } from './engine'
import { FakeBackend } from './fake-backend'

let db: ReviewAppDb

beforeEach(() => {
  db = createDb(`test-sync-${Math.random().toString(36).slice(2)}`)
})

function uniqueDbName(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}`
}

/** 模拟"已同步过"的本地数据：清空待发队列与游标 */
async function markSynced(target: ReviewAppDb): Promise<void> {
  await target.outbox.clear()
  await target.meta.clear()
}

describe('syncAll 推送', () => {
  it('本地改 3 行 → 服务器收到 snake_case，本地 updated_at 变为服务器时间，outbox 清空', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '极限',
      contentMd: '# 极限',
      tags: ['calculus'],
    })
    const mistake = await createMistakePoint(db, { contentMd: '符号写反', tags: [], kpId: kp.id })
    // 服务器时钟在本地行创建之后启动，保证推送覆写的服务器时间可区分
    const backend = new FakeBackend()

    const result = await syncAll(db, backend)

    expect(result.pushedRows).toBe(3)
    expect(result.pulledRows).toBe(0)

    const serverSubject = backend.get('subjects', subject.id)!
    expect(serverSubject).toMatchObject({ user_id: 'local', name: '数学', sort_order: 0, deleted: false })
    expect(serverSubject).not.toHaveProperty('userId')
    expect(serverSubject).not.toHaveProperty('sortOrder')

    // 本地行被服务器返回行覆盖：updated_at 变为服务器时间
    const localSubject = (await db.subjects.get(subject.id))!
    expect(localSubject.updatedAt).toBe(serverSubject.updated_at)
    expect(localSubject.updatedAt).not.toBe(subject.updatedAt)

    // ack 覆盖后 card 内 Date 已复活
    const localKp = (await db.knowledge_points.get(kp.id))!
    expect(localKp.card.due).toBeInstanceOf(Date)

    expect(backend.get('mistake_points', mistake.id)).toMatchObject({
      content_md: '符号写反',
      kp_id: kp.id,
      error_count: 1,
    })

    expect(await db.outbox.count()).toBe(0)
  })

  it('陈旧快照跳过：同一行连续两次修改只推最新快照，两条 outbox 都被清掉', async () => {
    const backend = new FakeBackend()
    const subject = await createSubject(db, 'v1', 0)
    await renameSubject(db, subject.id, 'v2')

    const result = await syncAll(db, backend)

    expect(result.pushedRows).toBe(1)
    expect(backend.get('subjects', subject.id)!.name).toBe('v2')
    expect(await db.outbox.count()).toBe(0)
  })
})

describe("推送载荷清洗（'local' 归属兜底）", () => {
  const uid = 'user-xyz789'
  const moment = '2026-02-02T03:04:05.000Z'
  const logShape = {
    due: moment,
    review: moment,
    stability: 1,
    difficulty: 5,
    elapsed_days: 0,
    last_elapsed_days: 0,
    scheduled_days: 0,
    learning_steps: 0,
  }

  /** 模拟登出期间遗留的 outbox：一条 userId='local' 载荷 + 一条已是正常 uuid 归属的载荷 */
  async function seedOutbox(): Promise<{ localLogId: string; claimedLogId: string }> {
    const localLogId = crypto.randomUUID()
    const claimedLogId = crypto.randomUUID()
    await db.outbox.bulkAdd([
      {
        table: 'review_logs',
        op: 'upsert',
        rowId: localLogId,
        payload: { id: localLogId, userId: 'local', kpId: 'kp-1', rating: 3, log: logShape, reviewedAt: moment },
      },
      {
        table: 'review_logs',
        op: 'upsert',
        rowId: claimedLogId,
        payload: { id: claimedLogId, userId: 'user-abc', kpId: 'kp-1', rating: 2, log: logShape, reviewedAt: moment },
      },
    ])
    return { localLogId, claimedLogId }
  }

  it('传有效 uid：local 载荷替换为 uid，其他账号的载荷保留在队列', async () => {
    const backend = new FakeBackend()
    const { localLogId, claimedLogId } = await seedOutbox()

    const result = await syncAll(db, backend, uid)

    expect(result.pushedRows).toBe(1)
    expect(backend.get('review_logs', localLogId)!.user_id).toBe(uid)
    expect(backend.get('review_logs', claimedLogId)).toBeUndefined()
    expect((await db.outbox.toArray()).map((entry) => entry.rowId)).toEqual([claimedLogId])
  })

  it('不传 uid：载荷原样（local 仍为 local）', async () => {
    const backend = new FakeBackend()
    const { localLogId, claimedLogId } = await seedOutbox()

    await syncAll(db, backend)

    expect(backend.get('review_logs', localLogId)!.user_id).toBe('local')
    expect(backend.get('review_logs', claimedLogId)!.user_id).toBe('user-abc')
  })

  it("uid 为 'local'：载荷原样（local 仍为 local）", async () => {
    const backend = new FakeBackend()
    const { localLogId } = await seedOutbox()

    await syncAll(db, backend, 'local')

    expect(backend.get('review_logs', localLogId)!.user_id).toBe('local')
  })
})

describe('syncAll 扩展表（v2）', () => {
  it('user_settings 推送/拉取 roundtrip：snake_case 落服务器，标准 LWW 覆盖本地', async () => {
    const backend = new FakeBackend()
    await saveUserSettings(db, { fsrsWeights: [0.5, 1.2, 3.1] })
    const localId = ((await db.user_settings.toArray())[0]!).id

    // 推送：camelCase → snake_case，触发器覆写 updated_at
    const pushed = await syncAll(db, backend)
    expect(pushed.pushedRows).toBe(1)
    const serverRow = backend.get('user_settings', localId)!
    expect(serverRow).toMatchObject({ user_id: 'local', fsrs_weights: [0.5, 1.2, 3.1] })
    expect(serverRow).not.toHaveProperty('fsrsWeights')
    expect(serverRow.weights_updated_at).toBeTypeOf('string')
    expect(await db.outbox.count()).toBe(0)

    // 拉取：远端同 id 行 updated_at 更新 → 标准 LWW 覆盖本地
    backend.tick(60_000)
    const newerIso = new Date(backend.nowMs).toISOString()
    backend.seed('user_settings', {
      id: localId,
      user_id: 'local',
      fsrs_weights: [9.9],
      weights_updated_at: newerIso,
      created_at: serverRow.created_at,
      updated_at: newerIso,
    })
    const pulled = await syncAll(db, backend)
    expect(pulled.pulledRows).toBe(1)

    const local = (await db.user_settings.get(localId))!
    expect(local.fsrsWeights).toEqual([9.9])
    expect(local.weightsUpdatedAt).toBe(newerIso)
    expect(local.updatedAt).toBe(newerIso)
  })
})

describe('syncAll 拉取', () => {
  it('拉取新增：远端行插入本地，card.due 复活为 Date', async () => {
    const backend = new FakeBackend()
    const due = '2026-03-01T00:00:00.000Z'
    backend.seed('knowledge_points', {
      id: crypto.randomUUID(),
      user_id: 'uid-x',
      subject_id: crypto.randomUUID(),
      name: '远端知识点',
      content_md: '# 内容',
      tags: ['a'],
      card: {
        due,
        stability: 0,
        difficulty: 0,
        elapsed_days: 0,
        scheduled_days: 0,
        learning_steps: 0,
        reps: 0,
        lapses: 0,
        state: 0,
      },
      due,
      deleted: false,
      created_at: '2026-02-01T00:00:00.000Z',
      updated_at: '2026-02-01T00:00:00.000Z',
    })

    const result = await syncAll(db, backend)

    expect(result.pulledRows).toBe(1)
    const rows = await db.knowledge_points.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.name).toBe('远端知识点')
    expect(rows[0]!.card.due).toBeInstanceOf(Date)
    expect((rows[0]!.card.due as Date).toISOString()).toBe(due)
    expect(rows[0]!.updatedAt).toBe('2026-02-01T00:00:00.000Z')
  })

  it('拉取更新 LWW：远端较新则覆盖本地，远端较旧则本地不动', async () => {
    const backend = new FakeBackend()
    const subject = await createSubject(db, '本地版', 0)
    await markSynced(db)

    // 远端较新 → 覆盖
    backend.tick(60_000)
    backend.seed('subjects', {
      id: subject.id,
      user_id: 'local',
      name: '远端新版',
      sort_order: 0,
      deleted: false,
      created_at: subject.createdAt,
      updated_at: new Date(backend.nowMs).toISOString(),
    })
    const newer = await syncAll(db, backend)
    expect(newer.pulledRows).toBe(1)
    expect((await db.subjects.get(subject.id))!.name).toBe('远端新版')

    // 远端较旧（仍落在 60s 重叠窗内）→ 忽略
    const localUpdatedAt = (await db.subjects.get(subject.id))!.updatedAt
    backend.nowMs = Date.parse(localUpdatedAt) - 1000
    backend.seed('subjects', {
      id: subject.id,
      user_id: 'local',
      name: '远端旧版',
      sort_order: 0,
      deleted: false,
      created_at: subject.createdAt,
      updated_at: new Date(backend.nowMs).toISOString(),
    })
    const older = await syncAll(db, backend)
    expect(older.pulledRows).toBe(0)
    const kept = (await db.subjects.get(subject.id))!
    expect(kept.name).toBe('远端新版')
    expect(kept.updatedAt).toBe(localUpdatedAt)
  })

  it('待推保护：拉取跳过仍待推的行，随后的推送让本地版本胜出', async () => {
    const backend = new FakeBackend()
    const subject = await createSubject(db, '原版', 0)

    // 包装 backend：推送落库前模拟用户又编辑了同一行（改本地行 + 写新 outbox 条目）
    const racingBackend: SyncBackend = {
      pull: (table, sinceIso, offset, limit) => backend.pull(table, sinceIso, offset, limit),
      push: async (table, rows) => {
        await renameSubject(db, subject.id, '推送期间的新编辑')
        return backend.push(table, rows)
      },
    }

    const first = await syncAll(db, racingBackend)
    // 推送期间产生的新 outbox 条目使拉取跳过该行
    expect(first.skippedConflicts).toBe(1)
    expect((await db.subjects.get(subject.id))!.name).toBe('推送期间的新编辑')
    expect(await db.outbox.count()).toBe(1) // 只剩推送期间写入的新条目

    const second = await syncAll(db, backend)
    expect(second.pushedRows).toBe(1)
    expect(second.skippedConflicts).toBe(0)
    expect(backend.get('subjects', subject.id)!.name).toBe('推送期间的新编辑')
    expect(await db.outbox.count()).toBe(0)
  })

  it('双端合流：A 改甲、B 改乙，各自同步后两端收敛到相同的两行', async () => {
    const backend = new FakeBackend()
    const dbA = createDb(uniqueDbName('sync-a'))
    const dbB = createDb(uniqueDbName('sync-b'))

    const jia = await createSubject(dbA, '甲', 0)
    const yi = await createSubject(dbB, '乙', 0)

    await syncAll(dbA, backend) // A 推甲
    await syncAll(dbB, backend) // B 推乙 + 拉甲
    await syncAll(dbA, backend) // A 拉乙

    for (const target of [dbA, dbB]) {
      const rows = await target.subjects.toArray()
      expect(rows.map((row) => row.name).sort()).toEqual(['乙', '甲'])
    }
    // 同一行在两端的 updatedAt 收敛到服务器时间
    const aJia = (await dbA.subjects.get(jia.id))!
    const bJia = (await dbB.subjects.get(jia.id))!
    expect(aJia.updatedAt).toBe(bJia.updatedAt)
    expect(aJia.updatedAt).toBe(backend.get('subjects', jia.id)!.updated_at)
    const aYi = (await dbA.subjects.get(yi.id))!
    const bYi = (await dbB.subjects.get(yi.id))!
    expect(aYi.updatedAt).toBe(bYi.updatedAt)
  })

  it('双端同改冲突：后推者胜，先推端再拉取后本地也变为后者的版本', async () => {
    const backend = new FakeBackend()
    const dbA = createDb(uniqueDbName('sync-a'))
    const dbB = createDb(uniqueDbName('sync-b'))

    const shared = await createSubject(dbA, '初始', 0)
    await syncAll(dbA, backend) // 服务器 = 初始
    await syncAll(dbB, backend) // B 拉到初始

    await renameSubject(dbA, shared.id, 'A改')
    await renameSubject(dbB, shared.id, 'B改')

    await syncAll(dbA, backend) // A 先推
    expect(backend.get('subjects', shared.id)!.name).toBe('A改')

    await syncAll(dbB, backend) // B 后推：服务器上 B 的版本胜出
    expect(backend.get('subjects', shared.id)!.name).toBe('B改')
    expect((await dbB.subjects.get(shared.id))!.name).toBe('B改')

    await syncAll(dbA, backend) // A 再同步（无待推，纯拉取）
    const aRow = (await dbA.subjects.get(shared.id))!
    expect(aRow.name).toBe('B改')
    expect(aRow.updatedAt).toBe(backend.get('subjects', shared.id)!.updated_at)
  })

  it('review_logs 只追加：不重复插入、同 id 不覆盖本地', async () => {
    const backend = new FakeBackend()
    const logId = crypto.randomUUID()
    const moment = '2026-02-02T03:04:05.000Z'
    const logShape = {
      due: moment,
      review: moment,
      stability: 1,
      difficulty: 5,
      elapsed_days: 0,
      last_elapsed_days: 0,
      scheduled_days: 0,
      learning_steps: 0,
    }
    backend.seed('review_logs', {
      id: logId,
      user_id: 'uid-x',
      kp_id: crypto.randomUUID(),
      rating: 1,
      log: logShape,
      reviewed_at: moment,
    })

    const first = await syncAll(db, backend)
    expect(first.pulledRows).toBe(1)
    expect(await db.review_logs.count()).toBe(1)
    const pulled = (await db.review_logs.get(logId))!
    expect(pulled.rating).toBe(1)
    expect(pulled.log.due).toBeInstanceOf(Date)
    expect(pulled.log.review).toBeInstanceOf(Date)

    // 再同步：重叠窗幂等重取，同 id 不重复插入
    await syncAll(db, backend)
    expect(await db.review_logs.count()).toBe(1)

    // 远端同 id 行变化：只插不更，本地原样
    backend.seed('review_logs', {
      id: logId,
      user_id: 'uid-x',
      kp_id: crypto.randomUUID(),
      rating: 4,
      log: logShape,
      reviewed_at: '2026-05-05T00:00:00.000Z',
    })
    const third = await syncAll(db, backend)
    expect(third.pulledRows).toBe(0)
    expect(await db.review_logs.count()).toBe(1)
    expect(((await db.review_logs.get(logId))!).rating).toBe(1)
  })

  it('分页：250 行相同 updated_at 全部拉到（offset 翻页不受时间游标限制）', async () => {
    const backend = new FakeBackend()
    const sameTs = '2026-02-01T00:00:00.000Z'
    for (let i = 0; i < 250; i++) {
      backend.seed('subjects', {
        id: `subject-${String(i).padStart(3, '0')}`,
        user_id: 'local',
        name: `科目 ${i}`,
        sort_order: 0,
        deleted: false,
        created_at: sameTs,
        updated_at: sameTs,
      })
    }

    const result = await syncAll(db, backend)

    // 一批 200 行拉不完，第二页补齐；旧的"游标=本页最大时间"翻页会因 gt 严格大于丢掉同时间戳的 50 行
    expect(result.pulledRows).toBe(250)
    expect(await db.subjects.count()).toBe(250)
    expect(backend.queries.filter((q) => q.table === 'subjects').map((q) => q.rowCount)).toEqual([200, 50])
    // 游标推进为这批行共同的 updated_at
    expect(((await db.meta.get('sync_cursor_subjects'))!).value).toBe(sameTs)
  })

  it('游标：二次同步查询次数不膨胀、不重复应用、游标不回退', async () => {
    const backend = new FakeBackend()
    backend.seed('subjects', {
      id: crypto.randomUUID(),
      user_id: 'local',
      name: '云端科目',
      sort_order: 0,
      deleted: false,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    })

    const first = await syncAll(db, backend)
    expect(first.pulledRows).toBe(1)
    expect(backend.queries).toHaveLength(7) // 每表恰好查一次（含 study_records）
    expect(((await db.meta.get('sync_cursor_subjects'))!).value).toBe('2026-01-01T00:00:00.000Z')

    const second = await syncAll(db, backend)
    expect(second.pushedRows).toBe(0)
    expect(second.pulledRows).toBe(0) // 无新数据，不重复应用
    expect(backend.queries).toHaveLength(14) // 仍是每表一次，无分页膨胀
    // 60 秒重叠窗（gt 严格大于）使游标行被幂等重取但不重复应用；其余无数据表返回 0 行
    const secondRun = backend.queries.slice(5)
    expect(secondRun.filter((q) => q.table !== 'subjects').every((q) => q.rowCount === 0)).toBe(true)
    expect(secondRun.find((q) => q.table === 'subjects')?.rowCount).toBe(1)
    // 游标不回退
    expect(((await db.meta.get('sync_cursor_subjects'))!).value).toBe('2026-01-01T00:00:00.000Z')
  })
})
