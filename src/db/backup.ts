import type { ReviewAppDb } from './db'
import { getCurrentUserId } from './current-user'
import type {
  Category,
  KnowledgePoint,
  MistakePoint,
  ReviewLogRecord,
  StudyRecord,
  Subject,
  UserSettings,
} from './types'
import { reviveCardDates, reviveLogDates } from '../sync/revive'
import { hasFiniteWeights, isTrainingLog } from '../fsrs/validation'

/**
 * 本地库全量备份/恢复。
 *
 * 备份文件为纯 JSON：card/log 内的 Date 经 JSON.stringify 的 toJSON 退化为 ISO 字符串，
 * 恢复时用 reviveCardDates/reviveLogDates 复活为真实 Date。
 */

export interface BackupFile {
  version: 1
  exportedAt: string
  tables: {
    subjects: Subject[]
    knowledge_points: KnowledgePoint[]
    mistake_points: MistakePoint[]
    review_logs: ReviewLogRecord[]
    categories: Category[]
    user_settings: UserSettings[]
    study_records: StudyRecord[]
  }
}

export interface ImportResult {
  /** 本地原本没有、导入新增的行数 */
  added: number
  /** 本地已有且导入版本较新、被覆盖的行数 */
  updated: number
}

type BackupTable =
  | 'subjects'
  | 'knowledge_points'
  | 'mistake_points'
  | 'review_logs'
  | 'categories'
  | 'user_settings'
  | 'study_records'

const BACKUP_TABLES: readonly BackupTable[] = [
  'subjects',
  'knowledge_points',
  'mistake_points',
  'review_logs',
  'categories',
  'user_settings',
  'study_records',
]

/** 全量导出七表（含软删除行），备份必须完整 */
export async function exportBackup(db: ReviewAppDb): Promise<BackupFile> {
  const [subjects, knowledge_points, mistake_points, review_logs, categories, user_settings, study_records] =
    await Promise.all([
      db.subjects.toArray(),
      db.knowledge_points.toArray(),
      db.mistake_points.toArray(),
      db.review_logs.toArray(),
      db.categories.toArray(),
      db.user_settings.toArray(),
      db.study_records.toArray(),
    ])
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      subjects,
      knowledge_points,
      mistake_points,
      review_logs,
      categories,
      user_settings,
      study_records,
    },
  }
}

/** 触发浏览器下载备份 JSON，文件名形如 review-backup-20260910-1447.json */
export function downloadBackup(file: BackupFile): void {
  const at = new Date(file.exportedAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `review-backup-${stamp}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 行级软校验：必须带 id 与时间字段（review_logs 为 reviewedAt，其余为 updatedAt） */
function isValidRow(table: BackupTable, row: unknown): boolean {
  if (!isRecord(row) || typeof row.id !== 'string' || row.id === '') return false
  if (typeof row.userId !== 'string' || !row.userId) return false
  if (table === 'review_logs' && !isTrainingLog(row as unknown as ReviewLogRecord)) return false
  if (table === 'user_settings' && row.fsrsWeights != null && !hasFiniteWeights(row.fsrsWeights)) return false
  const timeField = table === 'review_logs' ? 'reviewedAt' : 'updatedAt'
  return typeof row[timeField] === 'string' && !Number.isNaN(Date.parse(row[timeField]))
}

function validateTables(parsed: unknown): asserts parsed is BackupFile {
  if (!isRecord(parsed)) throw new Error('备份文件格式不正确')
  if (parsed.version !== 1) throw new Error('不支持的备份文件版本')
  const tables = parsed.tables
  if (!isRecord(tables)) throw new Error('备份文件缺少 tables 字段')
  for (const table of BACKUP_TABLES) {
    if (!Array.isArray(tables[table])) throw new Error(`备份文件缺少 ${table} 表数据`)
  }
}

/** 导入行落库前的整理：复活 card/log 内的 Date，'local' 行认领给当前用户 */
function normalizeRow(table: BackupTable, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row }
  if (out.userId === 'local') out.userId = getCurrentUserId()
  if (table === 'user_settings') out.id = out.userId
  // 接收时间只由云端分配，不能从备份带回推送载荷。
  if (table === 'review_logs') delete out.receivedAt
  for (const field of ['createdAt', 'updatedAt', 'due', 'reviewedAt', 'weightsUpdatedAt']) {
    if (typeof out[field] === 'string' && Number.isFinite(Date.parse(out[field]))) out[field] = new Date(out[field]).toISOString()
  }
  if (out.card) out.card = reviveCardDates(out.card as KnowledgePoint['card'])
  if (out.log) out.log = reviveLogDates(out.log as ReviewLogRecord['log'])
  return out
}

/**
 * 合并导入：与远端拉取同一套语义——
 *   - 本地无此行 → 写入并记 outbox（新增）；
 *   - 本地已有：除 review_logs 外均按 updatedAt LWW，导入较新才覆盖（记 outbox）；
 *   - review_logs 只追加：本地已有同 id → 跳过。
 * 全程单事务，畸形行静默跳过。
 */
export async function importBackup(db: ReviewAppDb, parsed: unknown): Promise<ImportResult> {
  validateTables(parsed)

  const result: ImportResult = { added: 0, updated: 0 }
  await db.transaction(
    'rw',
    [
      db.subjects,
      db.knowledge_points,
      db.mistake_points,
      db.review_logs,
      db.categories,
      db.user_settings,
      db.study_records,
      db.outbox,
    ],
    async () => {
      for (const table of BACKUP_TABLES) {
        const dataTable = db.table(table)
        const rows = (parsed.tables[table] as unknown[]).filter((row) => isValidRow(table, row))
        for (const raw of rows) {
          const row = normalizeRow(table, raw as Record<string, unknown>)
          const id = String(row.id)
          const local = (await dataTable.get(id)) as { updatedAt?: string } | undefined
          if (!local) {
            await dataTable.put(row)
            await db.outbox.add({ table, op: 'upsert', rowId: id, payload: row })
            result.added += 1
            continue
          }
          if (table === 'review_logs') continue // 只追加：同 id 已存在即跳过
          const importedMs = Date.parse(String(row.updatedAt))
          const localMs = Date.parse(String(local.updatedAt))
          if (!Number.isNaN(importedMs) && importedMs > localMs) {
            await dataTable.put(row)
            await db.outbox.add({ table, op: 'upsert', rowId: id, payload: row })
            result.updated += 1
          }
        }
      }
    },
  )
  return result
}
