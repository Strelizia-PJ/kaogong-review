import { State, type ReviewLog } from 'ts-fsrs'
import { expect, it, vi } from 'vitest'
import type { ReviewLogRecord } from '../db/types'
import { optimizeWeights } from './optimizer'

vi.mock('fsrs-browser', async () => {
  // rayon's browser helper registers a worker message listener at import time.
  vi.stubGlobal('self', { addEventListener() {}, removeEventListener() {} })
  const actual = await vi.importActual<typeof import('fsrs-browser')>('fsrs-browser')
  const { readFileSync } = await vi.importActual<{
    readFileSync(path: string): Uint8Array
  }>('node:fs')
  return {
    ...actual,
    default: () => actual.initSync({
      module: readFileSync('node_modules/fsrs-browser/fsrs_browser_bg.wasm'),
    }),
    // This small fixture only fits initial stability; it does not use rayon.
    initThreadPool: async () => {},
  }
})

it('真实 WASM：三次复习的卡片保留第二次复习样本，不触发 Rust 借用冲突', async () => {
  const logs: ReviewLogRecord[] = []
  for (let card = 0; card < 8; card++) {
    for (let review = 0; review < 3; review++) {
      const date = new Date(Date.UTC(2026, 0, 1 + review))
      logs.push({
        id: `${card}-${review}`,
        userId: 'local',
        kpId: `card-${card}`,
        rating: 3,
        reviewedAt: date.toISOString(),
        log: { rating: 3, state: State.Review, elapsed_days: review === 0 ? 0 : 1 } as ReviewLog,
      })
    }
  }
  try {
    const weights = await optimizeWeights(logs)
    expect(weights).toHaveLength(21)
    expect(weights.every(Number.isFinite)).toBe(true)
    // The same WASM runtime must remain usable for another optimization.
    await expect(optimizeWeights(logs)).resolves.toHaveLength(21)
  } finally {
    vi.unstubAllGlobals()
  }
})
