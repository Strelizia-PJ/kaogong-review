import Dexie, { type Table } from 'dexie'
import type {
  Category,
  KnowledgePoint,
  MetaEntry,
  MistakePoint,
  OutboxEntry,
  ReviewLogRecord,
  StudyRecord,
  Subject,
  UserSettings,
} from './types'

export interface ReviewAppDb extends Dexie {
  subjects: Table<Subject, string>
  knowledge_points: Table<KnowledgePoint, string>
  categories: Table<Category, string>
  user_settings: Table<UserSettings, string>
  mistake_points: Table<MistakePoint, string>
  review_logs: Table<ReviewLogRecord, string>
  study_records: Table<StudyRecord, string>
  outbox: Table<OutboxEntry, number>
  meta: Table<MetaEntry, string>
}

/** 未登录时的占位 userId；登录后的行归属见 current-user.ts / auth/adopt.ts */
export const DEFAULT_USER_ID = 'local'

/** v2 与 v1 共有的业务表索引；v2 新增 categories / user_settings 两表 */
const STORES = {
  subjects: 'id, userId, updatedAt, deleted',
  knowledge_points: 'id, userId, subjectId, due, updatedAt, deleted',
  mistake_points: 'id, userId, kpId, updatedAt, deleted',
  review_logs: 'id, userId, kpId, reviewedAt',
  outbox: '++seq, table, rowId',
  meta: 'key',
}

/** 工厂形式便于测试注入独立命名的数据库实例 */
export function createDb(name = 'review-app'): ReviewAppDb {
  const db = new Dexie(name) as ReviewAppDb
  // v1 声明必须保留：老库按 1 → 2 升级并执行 upgrade 回填
  db.version(1).stores(STORES)
  // v2：二级子类、分科目目标保持率、两级搁置、全局 FSRS 权重
  db.version(2)
    .stores({
      ...STORES,
      categories: 'id, userId, subjectId, updatedAt, deleted',
      user_settings: 'id, userId',
    })
    .upgrade(async (tx) => {
      // Dexie 无列默认值：老行缺的新字段在升级事务里一次性回填
      await tx
        .table('subjects')
        .toCollection()
        .modify((row: Record<string, unknown>) => {
          if (row.desiredRetention === undefined) row.desiredRetention = 0.9
          if (row.suspended === undefined) row.suspended = false
        })
      await tx
        .table('knowledge_points')
        .toCollection()
        .modify((row: Record<string, unknown>) => {
          if (row.categoryId === undefined) row.categoryId = null
          if (row.suspended === undefined) row.suspended = false
        })
    })
  // v3：每日学习时长（纯新增表，无 upgrade）
  db.version(3).stores({
    ...STORES,
    categories: 'id, userId, subjectId, updatedAt, deleted',
    user_settings: 'id, userId',
    study_records: 'id, userId, dayKey, updatedAt, deleted',
  })
  // v4：存量卡 due 一次性归正到「学习日边界」（本地 04:00，Anki 惯例）——
  // 老版本复习保留时刻钟点，晚复习会把到期推迟到次日同一时刻；归正后当天到期卡立即可复习。
  // updatedAt 不动（LWW 平局时本地胜，服务器时间戳随推送自然更新）；同事务写 outbox 快照同步上云。
  db.version(4).upgrade(async (tx) => {
    const points = tx.table('knowledge_points')
    const rows = (await points.toArray()) as KnowledgePoint[]
    for (const row of rows) {
      const d = new Date(row.due)
      d.setHours(4, 0, 0, 0)
      const next = d.toISOString()
      if (next === row.due) continue // 已是 04:00 边界：跳过（幂等，不写 outbox）
      row.due = next
      row.card.due = d // card 内 due 与镜像归一为同一个 Date
      await points.put(row)
      await tx.table('outbox').add({ table: 'knowledge_points', op: 'upsert', rowId: row.id, payload: row })
    }
  })
  // v5：user_settings 行主键统一为 userId（一行/用户不变量）——
  // 老版本首建行用随机 uuid，多端同账号各持一行（id 不同、user_id 相同）会在云端
  // user_id 唯一约束上相撞、卡死整条同步。幂等改写：id ≠ userId 的行改 id 为 userId，
  // 同事务把 outbox 中指向旧 id 的 user_settings 条目改写为新 id（seq 为主键，put 同 seq 即更新）。
  db.version(5).upgrade(async (tx) => {
    const settings = tx.table('user_settings')
    const outbox = tx.table('outbox')
    const pending = (await outbox.where('table').equals('user_settings').toArray()) as OutboxEntry[]
    const rows = (await settings.toArray()) as UserSettings[]
    for (const row of rows) {
      if (row.id === row.userId) continue // 已满足 id=userId 不变量：跳过（幂等，不动 outbox）
      const next: UserSettings = { ...row, id: row.userId }
      await settings.put(next)
      await settings.delete(row.id)
      for (const entry of pending) {
        if (entry.rowId !== row.id) continue
        entry.rowId = next.id
        ;(entry.payload as UserSettings).id = next.id
        await outbox.put(entry)
      }
    }
  })
  // v6：日志按云端接收时间增量同步；丢弃旧 reviewedAt 游标以回补历史漏行。
  db.version(6).stores({ review_logs: 'id, userId, kpId, reviewedAt, receivedAt' })
    .upgrade(async (tx) => {
      await tx.table('meta').where('key').startsWith('sync_cursor_').delete()
      // 历史设置 outbox 即使已失去原行，也要满足 id=userId；认领再处理 local→uid。
      const outbox = tx.table('outbox')
      const entries = await outbox.where('table').equals('user_settings').toArray() as OutboxEntry[]
      for (const entry of entries) {
        const row = entry.payload as UserSettings
        if (!row?.userId || (entry.rowId === row.userId && row.id === row.userId)) continue
        await outbox.put({ ...entry, rowId: row.userId, payload: { ...row, id: row.userId } })
      }
    })
  return db
}

/** 默认单例 */
export const db = createDb()
