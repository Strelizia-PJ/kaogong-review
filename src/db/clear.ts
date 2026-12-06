import type { ReviewAppDb } from './db'
import { SYNC_TABLES, type SyncTable } from '../sync/backend'

/** 清空后的各行数统计 */
export type ClearedCounts = Record<SyncTable | 'outbox' | 'meta', number>

/**
 * 清空七张业务表、待发队列和同步游标，单事务内完成。
 * 只影响本设备：云端数据不受影响，软删除行也一并物理清除。
 */
export async function clearLocalData(db: ReviewAppDb): Promise<ClearedCounts> {
  const tables = [...SYNC_TABLES, 'outbox', 'meta'] as const
  return db.transaction(
    'rw',
    tables.map((name) => db.table(name)),
    async () => {
      const counts = Object.fromEntries(await Promise.all(tables.map(async (name) => [name, await db.table(name).count()]))) as ClearedCounts
      await Promise.all(tables.map((name) => db.table(name).clear()))
      return counts
    },
  )
}
