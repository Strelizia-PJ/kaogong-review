import type { RealtimeChannel } from '@supabase/supabase-js'
import type { ReviewAppDb } from '../db/db'
import { adoptLocalData } from '../auth/adopt'
import { getSupabase, isSupabaseConfigured } from '../supabase/client'
import { createSupabaseBackend, SYNC_TABLES, type SyncBackend } from './backend'
import { syncAll, type SyncResult } from './engine'

/** 同步状态快照，设置页通过 useSyncExternalStore 订阅 */
export interface SyncState {
  status: 'idle' | 'syncing' | 'error' | 'unauthenticated'
  /** 最近一次成功同步完成时刻（ISO 字符串） */
  lastSyncAt: string | null
  error: string | null
  lastResult: SyncResult | null
}

/** outbox 写入后的防抖时长 */
const OUTBOX_DEBOUNCE_MS = 3_000
/** Realtime 变更后的防抖时长 */
const REALTIME_DEBOUNCE_MS = 2_000
/** Realtime 断线重连的指数退避序列：15s → 30s → 1m → 2m → 封顶 5m（收到 SUBSCRIBED 后重置） */
const RECONNECT_DELAYS_MS = [15_000, 30_000, 60_000, 120_000, 300_000] as const

let state: SyncState = { status: 'idle', lastSyncAt: null, error: null, lastResult: null }
const listeners = new Set<() => void>()

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export function getSyncState(): SyncState {
  return state
}

export function subscribeSyncState(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// ---- 调度器内部状态（initSyncScheduler 启动后才有意义）----

let started = false
let activeDb: ReviewAppDb | null = null
let activeBackend: SyncBackend | null = null
let authenticated = false
let currentSync: Promise<void> | null = null
let activeUid: string | null = null
let sessionController: AbortController | null = null
let rerunRequested = false
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryIndex = 0

function cancelRetry(): void {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
}

/**
 * 手动/自动同步入口。未启动或未登录时是 no-op；
 * 进行中时并发调用复用同一 Promise；异常只落到状态，不抛出。
 */
export function syncNow(): Promise<void> {
  if (!started || !authenticated || !activeDb || !activeBackend) return Promise.resolve()
  if (currentSync) {
    rerunRequested = true
    return currentSync
  }
  cancelRetry()
  const db = activeDb
  const backend = activeBackend
  const uid = activeUid!
  const controller = sessionController!
  currentSync = (async () => {
    do {
      rerunRequested = false
      setState({ status: 'syncing', error: null })
      try {
        controller.signal.throwIfAborted()
        await adoptLocalData(db, uid, controller.signal)
        controller.signal.throwIfAborted()
        const lastResult = await syncAll(db, backend, uid, controller.signal)
        if (controller.signal.aborted) return
        retryIndex = 0
        setState({ status: 'idle', lastSyncAt: new Date().toISOString(), lastResult, error: null })
      } catch (err) {
        if (controller.signal.aborted) return
        setState({ status: 'error', error: err instanceof Error ? err.message : String(err) })
        // 失败后退避补推，避免新写入触发的补跑变成紧循环。
        const delay = RECONNECT_DELAYS_MS[Math.min(retryIndex++, RECONNECT_DELAYS_MS.length - 1)]
        retryTimer = setTimeout(() => {
          retryTimer = null
          void syncNow()
        }, delay)
        rerunRequested = false
        return
      }
    } while (rerunRequested && authenticated && sessionController === controller)
  })().finally(() => {
    currentSync = null
    // 登录到新账号时旧请求尚未退出：新会话必须等旧会话退出后再开始。
    if (authenticated && sessionController !== controller) void syncNow()
  })
  return currentSync
}

/**
 * 在 main.tsx 调用一次；仅当配置了 Supabase 时生效。
 *
 * 登录态用 supabase.auth.getSession/onAuthStateChange 维护，仅登录状态下动作：
 *   1. 启动登录态确认后立即同步一次（后续登录同样触发）；
 *   2. db.outbox 的 creating hook → 3 秒防抖；
 *   3. Realtime postgres_changes（本人 user_id 的四表）→ 2 秒防抖；
 *      订阅失败/掉线按 15s→30s→1m→2m→5m 指数退避静默重连（仅在已配置且已登录时），
 *      重连成功后退避重置；Realtime 不可用不影响其他触发源；
 *   4. visibilitychange（转可见）与 window online → 立即。
 * 登出时 status='unauthenticated' 且不再触发。
 */
export function initSyncScheduler(db: ReviewAppDb): void {
  if (started || !isSupabaseConfigured()) return
  started = true
  activeDb = db
  const client = getSupabase()

  let uid: string | null = null
  let realtimeChannel: RealtimeChannel | null = null
  let outboxTimer: ReturnType<typeof setTimeout> | null = null
  let realtimeTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectIndex = 0

  const clearTimers = () => {
    if (outboxTimer) {
      clearTimeout(outboxTimer)
      outboxTimer = null
    }
    if (realtimeTimer) {
      clearTimeout(realtimeTimer)
      realtimeTimer = null
    }
  }

  const cancelReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    reconnectIndex = 0
  }

  /** 断线后按退避序列安排一次重连；仅登录状态下进行，已有 channel 或已排程时不重复 */
  const scheduleReconnect = () => {
    if (!uid || reconnectTimer || realtimeChannel) return
    const delay = RECONNECT_DELAYS_MS[Math.min(reconnectIndex, RECONNECT_DELAYS_MS.length - 1)]
    reconnectIndex += 1
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (uid && !realtimeChannel) subscribeRealtime(uid)
    }, delay)
  }

  const scheduleOutboxSync = () => {
    if (!uid) return
    if (outboxTimer) clearTimeout(outboxTimer)
    outboxTimer = setTimeout(() => {
      outboxTimer = null
      void syncNow()
    }, OUTBOX_DEBOUNCE_MS)
  }

  const scheduleRealtimeSync = () => {
    if (!uid) return
    if (realtimeTimer) clearTimeout(realtimeTimer)
    realtimeTimer = setTimeout(() => {
      realtimeTimer = null
      void syncNow()
    }, REALTIME_DEBOUNCE_MS)
  }

  const unsubscribeRealtime = () => {
    if (!realtimeChannel) return
    const channel = realtimeChannel
    realtimeChannel = null
    void client.removeChannel(channel).catch(() => {
      /* 静默降级 */
    })
  }

  const subscribeRealtime = (channelUid: string) => {
    if (realtimeChannel) return
    try {
      const channel = client.channel('sync')
      for (const table of SYNC_TABLES) {
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table, filter: `user_id=eq.${channelUid}` },
          () => scheduleRealtimeSync(),
        )
      }
      realtimeChannel = channel
      channel.subscribe((status) => {
        if (realtimeChannel !== channel) return
        if (status === 'SUBSCRIBED') {
          // 重连成功，退避从头计
          reconnectIndex = 0
          scheduleRealtimeSync()
          return
        }
        // 订阅失败/掉线静默降级：丢掉 channel 并按指数退避重连，Realtime 不可用不影响其他触发源
        if (realtimeChannel === channel) {
          realtimeChannel = null
          void client.removeChannel(channel).catch(() => { /* 重连不受清理失败影响 */ })
          scheduleReconnect()
        }
      })
    } catch {
      realtimeChannel = null
      scheduleReconnect()
    }
  }

  const onVisibilityChange = () => {
    if (uid && document.visibilityState === 'visible') void syncNow()
  }
  const onOnline = () => {
    if (uid) void syncNow()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('online', onOnline)

  const setUid = (next: string | null) => {
    if (uid === next && (next
      ? authenticated && sessionController && !sessionController.signal.aborted
      : state.status === 'unauthenticated')) return
    uid = next
    activeUid = next
    sessionController?.abort()
    sessionController = next ? new AbortController() : null
    activeBackend = next ? createSupabaseBackend(client, next, sessionController!.signal) : null
    rerunRequested = false
    cancelRetry()
    retryIndex = 0
    unsubscribeRealtime()
    clearTimers()
    cancelReconnect()
    if (!next) {
      authenticated = false
      setState({ status: 'unauthenticated', error: null, lastSyncAt: null, lastResult: null })
      return
    }
    authenticated = true
    setState({ status: 'idle', error: null, lastSyncAt: null, lastResult: null })
    subscribeRealtime(next)
    // 启动登录态确认 / 新登录：立即同步一次
    void syncNow()
  }

  let authRevision = 0
  void client.auth.getSession().then(({ data }) => {
    if (authRevision === 0) setUid(data.session?.user?.id ?? null)
  }).catch((err: unknown) => {
    if (authRevision === 0) setState({ status: 'error', error: err instanceof Error ? err.message : String(err) })
  })
  client.auth.onAuthStateChange((_event, session) => {
    const revision = ++authRevision
    // 立即取消旧请求；新会话的后台工作延后，避免在 Auth 回调锁内调用网络 API。
    if ((session?.user?.id ?? null) !== uid) {
      sessionController?.abort()
      authenticated = false
      cancelRetry()
    }
    setTimeout(() => {
      if (revision === authRevision) setUid(session?.user?.id ?? null)
    }, 0)
  })

  // 本地一有写入就安排同步；同步进行中写入的会在防抖后的下一轮补推
  db.outbox.hook('creating', () => {
    scheduleOutboxSync()
  })
}
