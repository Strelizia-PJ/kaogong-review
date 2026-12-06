import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDb, type ReviewAppDb } from '../db/db'
import { setCurrentUserId } from '../db/current-user'
import { createSubject, saveUserSettings } from '../db/repos'
import { exportBackup, importBackup } from '../db/backup'
import { adoptLocalData } from '../auth/adopt'
import { syncAll } from './engine'
import { FakeBackend } from './fake-backend'

let db: ReviewAppDb
const uid = '00000000-0000-4000-8000-000000000001'
beforeEach(() => {
  setCurrentUserId('local')
  db = createDb(`transport-${crypto.randomUUID()}`)
})
afterEach(async () => {
  setCurrentUserId('local')
  await db.delete()
})

it('登录认领删除旧设置主键的待发条目，包括上次认领遗留的孤立条目', async () => {
  await saveUserSettings(db, { examDate: '2026-12-27' })
  await adoptLocalData(db, uid)
  expect((await db.outbox.where('table').equals('user_settings').toArray()).map(e => e.rowId)).toEqual([uid])
  await db.outbox.add({ table: 'user_settings', op: 'upsert', rowId: 'local', payload: { id: 'local', userId: 'local' } })
  await adoptLocalData(db, uid)
  expect((await db.outbox.where('table').equals('user_settings').toArray()).map(e => e.rowId)).toEqual([uid])
  const backend = new FakeBackend()
  await syncAll(db, backend, uid)
  expect(backend.count('user_settings')).toBe(1)
})

it('本地设置备份导入已登录设备后按 uid 合并和入队', async () => {
  await saveUserSettings(db, { examDate: '2026-12-27' })
  const backup = JSON.parse(JSON.stringify(await exportBackup(db)))
  await db.user_settings.clear()
  await db.outbox.clear()
  setCurrentUserId(uid)
  await importBackup(db, backup)
  expect((await db.user_settings.toArray())[0].id).toBe(uid)
  expect((await db.outbox.toArray())[0].rowId).toBe(uid)
})

it('按接收时间拉取晚上传的旧日志，并忽略旧版 reviewedAt 游标', async () => {
  const backend = new FakeBackend(Date.parse('2026-10-03T00:00:00Z'))
  await db.meta.put({ key: 'sync_cursor_review_logs', value: '2099-01-01T00:00:00Z' })
  backend.seed('review_logs', { id: 'new', user_id: uid, kp_id: 'kp', rating: 3, reviewed_at: '2026-10-03T00:00:00Z' })
  await syncAll(db, backend, uid)
  backend.tick(120_000)
  backend.seed('review_logs', { id: 'late', user_id: uid, kp_id: 'kp', rating: 3, reviewed_at: '2026-10-01T00:00:00Z' })
  await syncAll(db, backend, uid)
  expect(await db.review_logs.get('late')).toBeDefined()
})

it('推送没有确认行时保留队列并报错', async () => {
  await createSubject(db, '数学', 0)
  const backend = { push: async () => [], pull: async () => [] }
  await expect(syncAll(db, backend, uid)).rejects.toThrow('确认')
  expect(await db.outbox.count()).toBe(1)
})

it('部分确认不会删除同批任何待发条目', async () => {
  await createSubject(db, '数学', 0)
  await createSubject(db, '英语', 1)
  const server = new FakeBackend()
  const backend = { pull: server.pull.bind(server), push: async (table: Parameters<typeof server.push>[0], rows: Record<string, unknown>[]) => (await server.push(table, rows)).slice(0, 1) }
  await expect(syncAll(db, backend)).rejects.toThrow('确认')
  expect(await db.outbox.count()).toBe(2)
})

it('切换账号保留另一账号的队列，游标互相独立', async () => {
  const other = '00000000-0000-4000-8000-000000000002'
  setCurrentUserId(other)
  await createSubject(db, '账号 A 的科目', 0)
  const backend = new FakeBackend()
  await db.meta.put({ key: `sync_cursor_${other}_subjects`, value: '2099-01-01T00:00:00Z' })
  backend.seed('subjects', { id: 'b', user_id: uid, name: 'B', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
  await syncAll(db, backend, uid)
  expect(backend.count('subjects')).toBe(1)
  expect(await db.outbox.count()).toBe(1)
  expect(await db.subjects.get('b')).toBeDefined()
})

it('会话取消后迟到的服务器确认不能覆盖本地或删除队列', async () => {
  setCurrentUserId(uid)
  const subject = await createSubject(db, '数学', 0)
  const server = new FakeBackend()
  const controller = new AbortController()
  let finish!: () => void
  let started!: () => void
  const waiting = new Promise<void>(resolve => { started = resolve })
  const backend = {
    pull: server.pull.bind(server),
    push: async (table: Parameters<typeof server.push>[0], rows: Record<string, unknown>[]) => {
      const acks = await server.push(table, rows)
      started()
      await new Promise<void>(resolve => { finish = resolve })
      return acks
    },
  }
  const pending = syncAll(db, backend, uid, controller.signal)
  await waiting
  controller.abort()
  finish()
  await expect(pending).rejects.toThrow()
  expect(await db.outbox.count()).toBe(1)
  expect((await db.subjects.get(subject.id))!.updatedAt).toBe(subject.updatedAt)
})

it('复习日志的幂等重推不改变接收时间或旧内容', async () => {
  const backend = new FakeBackend()
  const log = { id: 'log', userId: uid, kpId: 'kp', rating: 3, reviewedAt: '2026-01-01T00:00:00Z' }
  const first = (await backend.push('review_logs', [log]))[0]
  backend.tick(120_000)
  const second = (await backend.push('review_logs', [{ ...log, rating: 1, receivedAt: '2099-01-01T00:00:00Z' }]))[0]
  expect(second.receivedAt).toBe(first.receivedAt)
  expect(second.rating).toBe(3)
})
