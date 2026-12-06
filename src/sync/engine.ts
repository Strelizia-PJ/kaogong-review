import type { Card, ReviewLog } from 'ts-fsrs'
import { DEFAULT_USER_ID, type ReviewAppDb } from '../db/db'
import type { OutboxEntry } from '../db/types'
import { SYNC_TABLES, type SyncBackend, type SyncTable } from './backend'
import { reviveCardDates, reviveLogDates } from './revive'

/** 一次 syncAll 的统计 */
export interface SyncResult {
  /** 推送成功的行数（每个 (table,rowId) 只计最新快照一次） */
  pushedRows: number
  /** 拉取后实际应用（新增或覆盖）到本地的行数 */
  pulledRows: number
  /** 拉取时因本地存在待推 outbox 条目而被跳过的远端行数 */
  skippedConflicts: number
}

const PUSH_BATCH_SIZE = 200
const PULL_PAGE_SIZE = 200
/** 拉取重叠窗：容忍服务器端提交顺序/时钟抖动导致的漏行，重复拉到的行会被 LWW 幂等忽略 */
const PULL_OVERLAP_MS = 60_000
const EPOCH_ISO = '1970-01-01T00:00:00.000Z'

/** 顶层 ISO 时间字段：统一为 Z 格式，保证本地索引查询（due/reviewedAt 的字符串比较）语义一致 */
const ISO_FIELDS = ['createdAt', 'updatedAt', 'due', 'reviewedAt', 'receivedAt'] as const

// ---- 模块级 in-flight 守卫：并发 syncAll 复用同一 Promise，避免推送/拉取交错 ----
const inFlight = new WeakMap<ReviewAppDb, { uid?: string; backend: SyncBackend; promise: Promise<SyncResult> }>()

export function syncAll(db: ReviewAppDb, backend: SyncBackend, uid?: string, signal?: AbortSignal): Promise<SyncResult> {
  const previous = inFlight.get(db)
  if (previous?.uid === uid && previous?.backend === backend) return previous.promise
  // 同一库不同会话串行；不同库互不阻塞。旧会话失败也不能阻止新会话启动。
  const promise = (previous ? previous.promise.catch(() => undefined) : Promise.resolve())
    .then(() => runSyncAll(db, backend, uid, signal))
    .finally(() => {
      if (inFlight.get(db)?.promise === promise) inFlight.delete(db)
    })
  inFlight.set(db, { uid, backend, promise })
  return promise
}

async function runSyncAll(db: ReviewAppDb, backend: SyncBackend, uid?: string, signal?: AbortSignal): Promise<SyncResult> {
  signal?.throwIfAborted()
  const result: SyncResult = { pushedRows: 0, pulledRows: 0, skippedConflicts: 0 }
  await pushPhase(db, backend, result, uid, signal)
  await pullPhase(db, backend, result, uid, signal)
  return result
}

// ---------- 推送（先推后拉） ----------

/**
 * 推送前清洗载荷：登出期间写入的行 userId 是 'local'，发给云端 uuid 列会被 PostgREST
 * 拒绝并卡死整条同步。传入了有效 uid 时把陈旧 'local' 载荷替换为 uid（兜底修复所有表）。
 * 只改发往 backend 的快照，不动 outbox 存量——推送成功后 ack 行会带真实 uid 回写本地。
 */
function sanitizePushPayload(
  payload: Record<string, unknown>,
  uid: string | undefined,
): Record<string, unknown> {
  if (!uid || uid === DEFAULT_USER_ID) return payload
  if (payload.userId === DEFAULT_USER_ID) return { ...payload, userId: uid }
  return payload
}

async function pushPhase(
  db: ReviewAppDb,
  backend: SyncBackend,
  result: SyncResult,
  uid?: string,
  signal?: AbortSignal,
): Promise<void> {
  // outbox 以自增 seq 为主键，toArray 按 seq 升序返回
  const entries = await db.outbox.toArray()
  if (entries.length === 0) return

  // 每个 (table, rowId) 只推最新一条快照；旧快照自然跳过，成功后一并删除
  const latestByKey = new Map<string, OutboxEntry>()
  for (const entry of entries) {
    const owner = (entry.payload as Record<string, unknown>)?.userId
    if (uid && uid !== DEFAULT_USER_ID && owner !== uid && owner !== DEFAULT_USER_ID) continue
    latestByKey.set(`${entry.table}::${entry.rowId}`, entry)
  }
  const byTable = new Map<SyncTable, OutboxEntry[]>()
  for (const entry of latestByKey.values()) {
    const list = byTable.get(entry.table) ?? []
    list.push(entry)
    byTable.set(entry.table, list)
  }

  for (const [table, group] of byTable) {
    const dataTable = db.table(table)
    for (let start = 0; start < group.length; start += PUSH_BATCH_SIZE) {
      const batch = group.slice(start, start + PUSH_BATCH_SIZE)
      signal?.throwIfAborted()
      const acks = await backend.push(
        table,
        batch.map((entry) => sanitizePushPayload(entry.payload as Record<string, unknown>, uid)),
      )
      signal?.throwIfAborted()
      // 服务器返回行按 id 对齐（PostgREST 不保证返回顺序）
      const ackById = new Map(acks.map((row): [string, Record<string, unknown>] => [String(row.id), row]))
      if (acks.length !== batch.length || ackById.size !== batch.length || batch.some((entry) => {
        const ack = ackById.get(entry.rowId)
        return !ack || (uid && uid !== DEFAULT_USER_ID && ack.userId !== uid)
      })) {
        throw new Error(`推送 ${table} 失败：服务器确认行不完整或归属不一致，待发数据已保留`)
      }

      // 单事务内完成：ack 覆盖本地 + 清理已处理 outbox（含跳过的旧快照）
      await db.transaction('rw', [dataTable, db.outbox], async () => {
        signal?.throwIfAborted()
        for (const entry of batch) {
          signal?.throwIfAborted()
          let hasNewer = false
          const staleSeqs: number[] = []
          await db.outbox
            .where('rowId')
            .equals(entry.rowId)
            .each((candidate) => {
              if (candidate.table !== entry.table) return
              // 推送期间本地又改了（seq 更大的新条目）→ 不覆盖本地，留给下轮
              if ((candidate.seq ?? 0) > (entry.seq ?? 0)) hasNewer = true
              else if (candidate.seq !== undefined) staleSeqs.push(candidate.seq)
            })
          if (!hasNewer) {
            const ack = ackById.get(entry.rowId)
            if (ack) await dataTable.put(reviveRow(table, ack))
          }
          if (staleSeqs.length > 0) await db.outbox.bulkDelete(staleSeqs)
        }
        signal?.throwIfAborted()
      })
      result.pushedRows += batch.length
    }
  }
}

// ---------- 拉取 ----------

async function pullPhase(db: ReviewAppDb, backend: SyncBackend, result: SyncResult, uid?: string, signal?: AbortSignal): Promise<void> {
  for (const table of SYNC_TABLES) {
    signal?.throwIfAborted()
    const scope = uid && uid !== DEFAULT_USER_ID ? `${uid}_` : ''
    const metaKey = `sync_cursor_${scope}${table}${table === 'review_logs' ? '_received_v1' : ''}`
    const timeField = table === 'review_logs' ? 'receivedAt' : 'updatedAt'
    const stored = await db.meta.get(metaKey)
    const cursorMs = stored && typeof stored.value === 'string' ? Date.parse(stored.value) : NaN
    // since = 游标 - 60 秒重叠窗；首次无游标则从头拉
    const since = Number.isNaN(cursorMs)
      ? EPOCH_ISO
      : new Date(cursorMs - PULL_OVERLAP_MS).toISOString()
    // 游标不回退的基线
    const storedMs = Number.isNaN(cursorMs) ? -Infinity : cursorMs

    // offset 翻页循环，直到取不满一批（排序键含 id，相同时间戳的行也不会被跳过）
    let maxCursorMs: number | null = null
    let offset = 0
    for (;;) {
      const rows = await backend.pull(table, since, offset, PULL_PAGE_SIZE)
      signal?.throwIfAborted()
      for (const raw of rows) {
        signal?.throwIfAborted()
        if (uid && uid !== DEFAULT_USER_ID && raw.userId !== uid) throw new Error(`拉取 ${table} 失败：数据归属与登录账号不一致`)
        const row = reviveRow(table, raw)
        await mergePulledRow(db, table, row, result, signal)
        const ms = Date.parse(String(row[timeField]))
        if (!Number.isNaN(ms) && (maxCursorMs === null || ms > maxCursorMs)) maxCursorMs = ms
      }
      offset += rows.length
      if (rows.length < PULL_PAGE_SIZE) break
    }

    // 游标推进为本次见到的最大时间；无结果不推进、永不回退
    if (maxCursorMs !== null && maxCursorMs > storedMs) {
      signal?.throwIfAborted()
      await db.meta.put({ key: metaKey, value: new Date(maxCursorMs).toISOString() })
    }
  }
}

/** 合并一条远端行（已 revive），返回是否应用到了本地 */
async function mergePulledRow(
  db: ReviewAppDb,
  table: SyncTable,
  row: Record<string, unknown>,
  result: SyncResult,
  signal?: AbortSignal,
): Promise<void> {
  const id = String(row.id)
  const dataTable = db.table(table)
  await db.transaction('rw', [dataTable, db.outbox], async () => {
    signal?.throwIfAborted()
    // 待推保护：本地存在未推送的 outbox 条目 → 跳过（本地待推版本稍后以更新的服务器时间覆盖云端）
    const pending = await db.outbox
      .where('rowId')
      .equals(id)
      .filter((entry) => entry.table === table)
      .count()
    if (pending > 0) {
      result.skippedConflicts += 1
      return
    }
    const local = (await dataTable.get(id)) as { updatedAt?: string } | undefined
    if (!local) {
      await dataTable.put(row)
      signal?.throwIfAborted()
      result.pulledRows += 1
      return
    }
    // review_logs 只追加：本地已有同 id 日志则跳过，永不覆盖
    if (table === 'review_logs') return
    // LWW：远端较新才覆盖；本地更新或相等 → 忽略
    const remoteMs = Date.parse(String(row.updatedAt))
    const localMs = Date.parse(String(local.updatedAt))
    if (!Number.isNaN(remoteMs) && remoteMs > localMs) {
      await dataTable.put(row)
      signal?.throwIfAborted()
      result.pulledRows += 1
    }
  })
}

// ---------- 远端行落库前的整理 ----------

/**
 * 服务器行 → 本地行：
 * 1. 顶层 ISO 时间字段统一为 Z 格式（云端 timestamptz 可能是 +00:00 格式）；
 * 2. card/log 内的 Date 字段复活（JSON 往返后是字符串，ts-fsrs 需要真实 Date）。
 */
function reviveRow(table: SyncTable, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row }
  for (const field of ISO_FIELDS) {
    const value = out[field]
    if (typeof value === 'string') out[field] = new Date(value).toISOString()
  }
  if (table === 'knowledge_points' && row.card) {
    out.card = reviveCardDates(row.card as Card)
  }
  if (table === 'review_logs' && row.log) {
    out.log = reviveLogDates(row.log as ReviewLog)
  }
  return out
}
