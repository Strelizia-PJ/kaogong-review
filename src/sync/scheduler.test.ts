import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  sync: vi.fn(), adopt: vi.fn(), getSession: vi.fn(),
  creating: undefined as (() => void) | undefined,
  auth: undefined as ((event: string, session: { user: { id: string } } | null) => void) | undefined,
}))
vi.mock('../supabase/client', () => ({
  isSupabaseConfigured: () => true,
  getSupabase: () => ({
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: (callback: typeof mocks.auth) => { mocks.auth = callback },
    },
    removeChannel: async () => {},
    channel: () => {
      const channel = { on: () => channel, subscribe: () => channel }
      return channel
    },
  }),
}))
vi.mock('./backend', () => ({ createSupabaseBackend: (_client: unknown, uid: string) => ({ uid }), SYNC_TABLES: [] }))
vi.mock('./engine', () => ({ syncAll: mocks.sync }))
vi.mock('../auth/adopt', () => ({ adoptLocalData: mocks.adopt }))

const wait = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))
const result = { pushedRows: 0, pulledRows: 0, skippedConflicts: 0 }

beforeEach(() => {
  vi.resetModules()
  mocks.sync.mockReset()
  mocks.adopt.mockReset().mockResolvedValue(undefined)
  mocks.getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } })
  vi.stubGlobal('document', { addEventListener() {} })
  vi.stubGlobal('window', { addEventListener() {} })
})
afterEach(async () => {
  mocks.auth?.('SIGNED_OUT', null)
  await wait()
  vi.unstubAllGlobals()
})

async function start() {
  const scheduler = await import('./scheduler')
  scheduler.initSyncScheduler({ outbox: { hook: (_event: string, callback: () => void) => { mocks.creating = callback } } } as Parameters<typeof scheduler.initSyncScheduler>[0])
  await wait()
  return scheduler
}

it('慢同步期间新写入，3 秒防抖到期后在完成时补跑下一轮', async () => {
  let finish!: (value: typeof result) => void
  mocks.sync.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  mocks.sync.mockResolvedValue(result)
  const scheduler = await start()
  expect(mocks.sync).toHaveBeenCalledTimes(1)
  mocks.creating!()
  await wait(3200)
  finish(result)
  await scheduler.syncNow()
  expect(mocks.sync).toHaveBeenCalledTimes(2)
}, 8000)

it('退出登录取消旧会话，迟到响应不能将状态改回已同步', async () => {
  let finish!: (value: typeof result) => void
  mocks.sync.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const scheduler = await start()
  const signal = mocks.sync.mock.calls[0][3] as AbortSignal
  const running = scheduler.syncNow()
  mocks.auth!('SIGNED_OUT', null)
  await wait()
  expect(signal.aborted).toBe(true)
  finish(result)
  await running
  expect(scheduler.getSyncState().status).toBe('unauthenticated')
  expect(scheduler.getSyncState().lastSyncAt).toBeNull()
})

it('切换账号等待旧同步退出后使用新 uid 和 backend', async () => {
  let finish!: (value: typeof result) => void
  mocks.sync.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  mocks.sync.mockResolvedValue(result)
  await start()
  mocks.auth!('SIGNED_IN', { user: { id: 'u2' } })
  await wait()
  finish(result)
  await wait()
  expect(mocks.sync).toHaveBeenCalledTimes(2)
  expect(mocks.sync.mock.calls[1][2]).toBe('u2')
  expect(mocks.sync.mock.calls[1][1]).toEqual({ uid: 'u2' })
})

it('认领完成之前不推送，认领失败也不能清空队列或继续推送', async () => {
  mocks.adopt.mockRejectedValue(new Error('adoption failed'))
  const scheduler = await start()
  expect(mocks.sync).not.toHaveBeenCalled()
  expect(scheduler.getSyncState().status).toBe('error')
})

it('初始未登录明确显示未认证，不启动同步', async () => {
  mocks.getSession.mockResolvedValue({ data: { session: null } })
  const scheduler = await start()
  expect(scheduler.getSyncState().status).toBe('unauthenticated')
  expect(mocks.sync).not.toHaveBeenCalled()
})

it('快速退出并重新登录同账号，已取消的会话不能阻止恢复同步', async () => {
  let finish!: (value: typeof result) => void
  mocks.sync.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  mocks.sync.mockResolvedValue(result)
  await start()
  const oldSignal = mocks.sync.mock.calls[0][3] as AbortSignal
  mocks.auth!('SIGNED_OUT', null)
  mocks.auth!('SIGNED_IN', { user: { id: 'u1' } })
  await wait()
  expect(oldSignal.aborted).toBe(true)
  finish(result)
  await wait()
  expect(mocks.sync).toHaveBeenCalledTimes(2)
  expect((mocks.sync.mock.calls[1][3] as AbortSignal).aborted).toBe(false)
})
