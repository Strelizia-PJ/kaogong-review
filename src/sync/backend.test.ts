import { expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseBackend } from './backend'

function setup(data: Record<string, unknown>[] = []) {
  const query = {
    select: vi.fn(), eq: vi.fn(), gt: vi.fn(), order: vi.fn(), range: vi.fn(), upsert: vi.fn(), abortSignal: vi.fn(),
  }
  for (const method of [query.select, query.eq, query.gt, query.order, query.range, query.upsert]) method.mockReturnValue(query)
  query.abortSignal.mockResolvedValue({ data, error: null })
  const from = vi.fn().mockReturnValue(query)
  return { query, from, client: { from } as unknown as SupabaseClient }
}

it('日志查询按接收时间排序、带用户条件和取消信号', async () => {
  const { query, client } = setup([{ id: 'log', user_id: 'u1', received_at: '2026-01-01T00:00:00Z' }])
  const controller = new AbortController()
  const backend = createSupabaseBackend(client, 'u1', controller.signal)
  const rows = await backend.pull('review_logs', '1970-01-01T00:00:00Z', 200, 200)
  expect(query.eq).toHaveBeenCalledWith('user_id', 'u1')
  expect(query.gt).toHaveBeenCalledWith('received_at', '1970-01-01T00:00:00Z')
  expect(query.order).toHaveBeenCalledWith('received_at', { ascending: true })
  expect(query.range).toHaveBeenCalledWith(200, 399)
  expect(query.abortSignal).toHaveBeenCalledWith(controller.signal)
  expect(rows[0].receivedAt).toBe('2026-01-01T00:00:00Z')
})

it('推送日志不携带客户端接收时间，不能改变复习时间', async () => {
  const { query, client } = setup()
  const backend = createSupabaseBackend(client, 'u1')
  await backend.push('review_logs', [{ id: 'log', userId: 'u1', receivedAt: '2099', reviewedAt: '2026-01-01' }])
  expect(query.upsert).toHaveBeenCalledWith([{ id: 'log', user_id: 'u1', reviewed_at: '2026-01-01' }], { onConflict: 'id' })
})

it('backend 拒绝非当前用户载荷，避免误用绕过引擎的归属过滤', async () => {
  const { from, client } = setup()
  await expect(createSupabaseBackend(client, 'u1').push('subjects', [{ id: 's', userId: 'u2' }])).rejects.toThrow('归属')
  expect(from).not.toHaveBeenCalled()
})
