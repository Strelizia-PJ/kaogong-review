import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Supabase 客户端入口。
 *
 * 未配置（.env 缺 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 任一项）时应用以
 * 纯本地模式运行：调用方必须先用 isSupabaseConfigured() 判断，
 * 未配置时调用 getSupabase() 会抛错。
 */

let client: SupabaseClient | null = null

export function isSupabaseConfigured(): boolean {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)
}

/** 懒创建 + 单例；未配置时抛错（调用方须先判 isSupabaseConfigured） */
export function getSupabase(): SupabaseClient {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!url || !anonKey) {
    throw new Error('Supabase 未配置：请在 .env 中填写 VITE_SUPABASE_URL 与 VITE_SUPABASE_ANON_KEY')
  }
  if (!client) {
    client = createClient(url, anonKey)
  }
  return client
}

// ---------- 字段名映射（本地 camelCase ↔ 云端 snake_case） ----------
// 针对四表（subjects / knowledge_points / mistake_points / review_logs）的固定
// 字段集做显式映射，不做通用反射；未列出的顶层字段（id/name/tags/card/due/
// deleted/rating/log 等）原样传递。card 与 log 内部的 Date 对象不做复活，
// 序列化/反序列化处理属于阶段 7 同步引擎。

const SNAKE_FIELDS: Record<string, string> = {
  userId: 'user_id',
  subjectId: 'subject_id',
  categoryId: 'category_id',
  kpId: 'kp_id',
  contentMd: 'content_md',
  sortOrder: 'sort_order',
  errorCount: 'error_count',
  desiredRetention: 'desired_retention',
  fsrsWeights: 'fsrs_weights',
  weightsUpdatedAt: 'weights_updated_at',
  examDate: 'exam_date',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  reviewedAt: 'reviewed_at',
  receivedAt: 'received_at',
  dayKey: 'day_key',
}

const CAMEL_FIELDS: Record<string, string> = Object.fromEntries(
  Object.entries(SNAKE_FIELDS).map(([camel, snake]) => [snake, camel]),
)

/** 本地行 → 云端行（只改顶层字段名，值原样引用） */
export function toSnakeCase(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    out[SNAKE_FIELDS[key] ?? key] = value
  }
  return out
}

/** 云端行 → 本地行（只改顶层字段名，值原样引用） */
export function fromSnakeCase(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    out[CAMEL_FIELDS[key] ?? key] = value
  }
  return out
}
