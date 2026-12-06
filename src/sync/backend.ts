import type { SupabaseClient } from '@supabase/supabase-js'
import { fromSnakeCase, toSnakeCase } from '../supabase/client'

/** 参与同步的七张业务表 */
export type SyncTable =
  | 'subjects'
  | 'knowledge_points'
  | 'mistake_points'
  | 'review_logs'
  | 'categories'
  | 'user_settings'
  | 'study_records'

export const SYNC_TABLES: readonly SyncTable[] = [
  'subjects',
  'knowledge_points',
  'mistake_points',
  'review_logs',
  'categories',
  'user_settings',
  'study_records',
]

/**
 * 同步后端抽象：核心引擎只依赖此接口，便于用假 backend 做全量单测。
 * 返回行均已 fromSnakeCase；Date 复活由引擎侧负责。
 *
 * pull 按 (增量时间列, id) 复合升序排序，range 偏移分页：
 * 同一秒/相同时间戳的多行不会被时间游标跳过，取不满 limit 即拉取完毕。
 */
export interface SyncBackend {
  pull(table: SyncTable, sinceIso: string, offset: number, limit: number): Promise<Record<string, unknown>[]>
  /** upsert onConflict:'id'，返回服务器版本行 */
  push(table: SyncTable, rows: Record<string, unknown>[]): Promise<Record<string, unknown>[]>
}

/** 日志使用服务器接收时间，离线补传的旧复习时间不能作为同步游标。 */
function timeColumn(table: SyncTable): 'updated_at' | 'received_at' {
  return table === 'review_logs' ? 'received_at' : 'updated_at'
}

export function createSupabaseBackend(client: SupabaseClient, uid: string, signal?: AbortSignal): SyncBackend {
  return {
    async pull(table, sinceIso, offset, limit) {
      const column = timeColumn(table)
      const { data, error } = await client
        .from(table)
        .select('*')
        .eq('user_id', uid)
        .gt(column, sinceIso)
        .order(column, { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1)
        .abortSignal(signal ?? new AbortController().signal)
      if (error) {
        const hint = table === 'review_logs' && error.message.includes('received_at')
          ? '；请先执行云端迁移 0007_review_logs_received_at.sql' : ''
        throw new Error(`拉取 ${table} 失败：${error.message}${hint}`)
      }
      return (data ?? []).map((row) => fromSnakeCase(row as Record<string, unknown>))
    },

    async push(table, rows) {
      // 链式 .select() 使 PostgREST 以 return=representation 执行 upsert，带回服务器版本行
      // （本版本 supabase-js 的 upsert 选项不含 returning，等价写法即 upsert().select()）
      if (rows.some((row) => row.userId !== uid)) throw new Error('推送失败：数据归属与登录账号不一致')
      const payloads = rows.map((row) => {
        const payload = toSnakeCase(row)
        if (table === 'review_logs') delete payload.received_at
        return payload
      })
      const { data, error } = await client
        .from(table)
        .upsert(payloads, { onConflict: 'id' })
        .select('*')
        .abortSignal(signal ?? new AbortController().signal)
      if (error) throw new Error(`推送 ${table} 失败：${error.message}`)
      return (data ?? []).map((row) => fromSnakeCase(row as Record<string, unknown>))
    },
  }
}
