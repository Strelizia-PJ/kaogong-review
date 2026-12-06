import type { Table } from 'dexie'
import { DEFAULT_USER_ID, type ReviewAppDb } from '../db/db'
import type { OutboxEntry, ReviewLogRecord, UserSettings } from '../db/types'

/**
 * 数据认领：登录后把本地 'local' 名下的历史数据归属到当前用户。
 *
 * 语义（个人单用户应用）：
 *   - subjects / knowledge_points / mistake_points / categories / study_records
 *     五表：userId === 'local' 的行改为 uid，并 bump updatedAt，且在同一事务内逐行写入
 *     outbox（upsert 快照），等同步引擎推送到云端；
 *   - user_settings：主键恒等于 userId（一行/用户不变量，云端 user_id 有唯一约束），
 *     认领即把行 id 改为 uid——put 新行、删旧行，outbox rowId 用 uid；
 *   - review_logs：只把 userId 改为 uid，不改 reviewed_at、不 bump、不进 outbox
 *     —— 日志行在服务端按 INSERT 幂等写入，改完 userId 后推送仍走 upsert。
 * 幂等：已归属 uid 的行不会被再次处理，重复调用无副作用。
 */

/** 前三表共有的可认领行结构 */
interface ClaimableRow {
  id: string
  userId: string
  updatedAt: string
}

async function claimTable<T extends ClaimableRow>(
  db: ReviewAppDb,
  table: Table<T, string>,
  name: OutboxEntry['table'],
  uid: string,
  now: string,
): Promise<void> {
  const rows = await table.where('userId').equals(DEFAULT_USER_ID).toArray()
  for (const row of rows) {
    const updated: T = { ...row, userId: uid, updatedAt: now }
    await table.put(updated)
    const entry: OutboxEntry = { table: name, op: 'upsert', rowId: row.id, payload: updated }
    await db.outbox.add(entry)
  }
}

/**
 * user_settings 特殊认领：行 id 改写为 uid 后 put，旧 id ≠ uid 时删旧行，
 * outbox 条目的 rowId 同步用 uid（推送 onConflict:'id' 与云端 user_id 唯一约束对齐）。
 */
async function claimUserSettings(db: ReviewAppDb, uid: string, now: string): Promise<void> {
  const rows = await db.user_settings.where('userId').equals(DEFAULT_USER_ID).toArray()
  for (const row of rows) {
    const updated: UserSettings = { ...row, id: uid, userId: uid, updatedAt: now }
    await db.user_settings.put(updated)
    if (row.id !== uid) await db.user_settings.delete(row.id)
    await db.outbox.where('table').equals('user_settings')
      .filter((entry) => entry.rowId === row.id).delete()
    const entry: OutboxEntry = { table: 'user_settings', op: 'upsert', rowId: uid, payload: updated }
    await db.outbox.add(entry)
  }
  // 修复旧版认领后只剩 outbox、原设置行已删除的遗留条目。
  const stale = await db.outbox.where('table').equals('user_settings')
    .filter((entry) => {
      const owner = (entry.payload as Partial<UserSettings>)?.userId
      return entry.rowId !== uid && (owner === DEFAULT_USER_ID || owner === uid)
    }).toArray()
  if (stale.length > 0) {
    const current = await db.user_settings.get(uid)
    if (current) {
      await db.outbox.bulkDelete(stale.map((entry) => entry.seq!))
      const queued = await db.outbox.where('table').equals('user_settings')
        .filter((entry) => entry.rowId === uid).count()
      if (!queued) await db.outbox.add({ table: 'user_settings', op: 'upsert', rowId: uid, payload: current })
    }
  }
}

export async function adoptLocalData(db: ReviewAppDb, uid: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  const now = new Date().toISOString()
  await db.transaction(
    'rw',
    [
      db.subjects,
      db.knowledge_points,
      db.mistake_points,
      db.categories,
      db.user_settings,
      db.study_records,
      db.review_logs,
      db.outbox,
    ],
    async () => {
      signal?.throwIfAborted()
      await claimTable(db, db.subjects, 'subjects', uid, now)
      await claimTable(db, db.knowledge_points, 'knowledge_points', uid, now)
      await claimTable(db, db.mistake_points, 'mistake_points', uid, now)
      await claimTable(db, db.categories, 'categories', uid, now)
      await claimUserSettings(db, uid, now)
      await claimTable(db, db.study_records, 'study_records', uid, now)

      // 日志行只改归属：不动 reviewed_at，也不进 outbox
      const logs: ReviewLogRecord[] = await db.review_logs
        .where('userId')
        .equals(DEFAULT_USER_ID)
        .toArray()
      for (const log of logs) {
        await db.review_logs.put({ ...log, userId: uid })
      }
      // 会话在事务期间变化时整体回滚，不能让旧账号认领新会话的 local 数据。
      signal?.throwIfAborted()
    },
  )
}
