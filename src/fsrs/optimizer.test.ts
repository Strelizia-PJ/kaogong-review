import { generatorParameters, State, type ReviewLog } from 'ts-fsrs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReviewLogRecord } from '../db/types'
import { canOptimize, optimizeWeights } from './optimizer'

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
  initThreadPool: vi.fn(),
  constructorArgs: [] as Float32Array[],
  computeParameters: vi.fn(),
  free: vi.fn(),
}))

vi.mock('fsrs-browser', () => ({
  default: mocks.init,
  initThreadPool: mocks.initThreadPool,
  Fsrs: class {
    constructor(parameters?: Float32Array | null) {
      mocks.constructorArgs.push(parameters as Float32Array)
    }

    computeParameters = mocks.computeParameters
    free = mocks.free
  },
}))

function makeLog(kpId: string, rating: number, elapsedDays: number, at: number): ReviewLogRecord {
  const date = new Date(at)
  const log = {
    rating,
    state: State.Review,
    due: date,
    stability: 1,
    difficulty: 5,
    elapsed_days: elapsedDays,
    last_elapsed_days: 0,
    scheduled_days: elapsedDays,
    learning_steps: 0,
    reps: 1,
    lapses: 0,
    last_review: date,
    review: date,
  } as ReviewLog
  return { id: `log-${kpId}-${at}`, userId: 'u1', kpId, rating, log, reviewedAt: date.toISOString() }
}

function makeTrainingLogs(kpId: string, at = 1000): ReviewLogRecord[] {
  return [makeLog(kpId, 1, 0, at), makeLog(kpId, 3, 1, at + 1000)]
}

afterEach(() => {
  vi.clearAllMocks()
  mocks.free.mockReset()
})

describe('canOptimize 训练样本量三档', () => {
  it('<100 条：不可训练，提示还差多少条', () => {
    expect(canOptimize(99)).toEqual({ ok: false, hint: '复习记录还差 1 条即可训练（当前 99 条）' })
    expect(canOptimize(0).ok).toBe(false)
  })

  it('100–399 条：可训练但样本较少', () => {
    expect(canOptimize(100)).toEqual({ ok: true, hint: '样本较少，结果仅供参考' })
    expect(canOptimize(399)).toEqual({ ok: true, hint: '样本较少，结果仅供参考' })
  })

  it('≥400 条：可训练且样本充足', () => {
    expect(canOptimize(400)).toEqual({ ok: true, hint: '样本充足' })
  })
})

describe('optimizeWeights', () => {
  it('非有限权重不能作为优化成功结果返回', async () => {
    mocks.computeParameters.mockReturnValue(Float32Array.from({ length: 21 }, () => NaN))
    await expect(optimizeWeights(makeTrainingLogs('A'))).rejects.toThrow('数值不符合预期')
  })

  it('缺失日志、NaN/小数评分、非法时间和超出 uint32 的间隔不进入 WASM', async () => {
    const valid = makeLog('A', 3, 1, 1000)
    const invalid = [
      makeLog('A', NaN, 1, 1000),
      makeLog('A', 2.5, 1, 1000),
      { ...valid, log: undefined } as unknown as ReviewLogRecord,
      { ...valid, reviewedAt: 'invalid' },
      makeLog('A', 3, 0x1_0000_0000, 1000),
    ]
    await expect(optimizeWeights(invalid)).rejects.toThrow('没有可用的跨日复习样本')
    expect(mocks.computeParameters).not.toHaveBeenCalled()
  })

  it('没有跨域隔离时直接说明环境要求', async () => {
    vi.stubGlobal('window', { crossOriginIsolated: false })
    try {
      await expect(optimizeWeights(makeTrainingLogs('A'))).rejects.toThrow('COOP/COEP')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('按卡片分组、组内按时间排序映射输入，训练成功返回 21 项权重', async () => {
    vi.resetModules()
    const fresh = await import('./optimizer')
    mocks.init.mockResolvedValue(undefined)
    mocks.initThreadPool.mockResolvedValue(undefined)
    mocks.computeParameters.mockReturnValue(Float32Array.from({ length: 21 }, (_, i) => i))

    // 三张卡 A/B/C，传入顺序打乱，时间戳决定真实顺序
    const logs = [
      makeLog('C', 2, 5, 7000),
      makeLog('A', 3, 3, 5000),
      makeLog('B', 3, 0, 2000),
      makeLog('C', 4, 2, 3000),
      makeLog('A', 1, 0, 1000),
      makeLog('C', 1, 0, 1500),
    ]

    const weights = await fresh.optimizeWeights(logs)

    // 训练起点 = ts-fsrs 出厂权重（FSRS-6，21 项）
    expect(mocks.constructorArgs[0]).toEqual(Float32Array.from(generatorParameters().w))
    // 首次训练才初始化 WASM 与线程池
    expect(mocks.init).toHaveBeenCalledTimes(1)
    expect(mocks.initThreadPool).toHaveBeenCalledTimes(1)
    // 每次跨日复习都展开一条历史前缀；B 只有初次复习，因此不进入训练。
    expect(mocks.computeParameters).toHaveBeenCalledTimes(1)
    const [ratings, deltaTs, lengths, progress, enableShortTerm] = mocks.computeParameters.mock.calls[0]
    expect(Array.from(ratings as Uint32Array)).toEqual([1, 3, 1, 4, 1, 4, 2])
    expect(Array.from(deltaTs as Uint32Array)).toEqual([0, 3, 0, 2, 0, 2, 5])
    expect(Array.from(lengths as Uint32Array)).toEqual([2, 2, 3])
    expect(progress).toBeNull()
    expect(enableShortTerm).toBe(false)
    // 训练结束释放实例，结果转成 number[]
    expect(mocks.free).toHaveBeenCalledTimes(1)
    expect(weights).toEqual(Array.from({ length: 21 }, (_, i) => i))
  })

  it('同日复习保留在后续历史中，但仅跨日复习前缀作为训练目标', async () => {
    mocks.computeParameters.mockReturnValue(Float32Array.from({ length: 21 }, (_, i) => i))
    const logs = [
      makeLog('A', 1, 7, 1000),
      makeLog('A', 2, 0, 2000),
      makeLog('A', 3, 2, 3000),
      makeLog('A', 4, 0, 4000),
      makeLog('A', 3, 3, 5000),
    ]

    await optimizeWeights(logs)

    const [ratings, deltaTs, lengths] = mocks.computeParameters.mock.calls[0]
    expect(Array.from(ratings as Uint32Array)).toEqual([1, 2, 3, 1, 2, 3, 4, 3])
    expect(Array.from(deltaTs as Uint32Array)).toEqual([0, 0, 2, 0, 0, 2, 0, 3])
    expect(Array.from(lengths as Uint32Array)).toEqual([3, 5])
  })

  it('训练调用抛错时给出中文错误信息', async () => {
    mocks.computeParameters.mockImplementation(() => {
      throw new TypeError('bad_alloc')
    })
    await expect(optimizeWeights(makeTrainingLogs('A'))).rejects.toThrow('训练失败：复习样本可能存在异常')
  })

  it('全部只有初次或同日复习时拒绝训练且不调用 WASM', async () => {
    const logs = [
      makeLog('A', 1, 0, 1000),
      makeLog('A', 3, 0, 2000),
      makeLog('B', 4, 0, 3000),
    ]
    await expect(optimizeWeights(logs)).rejects.toThrow('没有可用的跨日复习样本')
    expect(mocks.computeParameters).not.toHaveBeenCalled()
  })

  it('WASM panic 后保留中文训练错误和 cause，且不释放实例', async () => {
    const panic = new WebAssembly.RuntimeError('unreachable')
    mocks.computeParameters.mockImplementation(() => {
      throw panic
    })

    let caught: unknown
    try {
      await optimizeWeights(makeTrainingLogs('A'))
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({ message: '训练失败：复习样本可能存在异常，请刷新页面后重试' })
    expect((caught as Error & { cause?: unknown }).cause).toBe(panic)
    expect(mocks.free).not.toHaveBeenCalled()
  })

  it('训练成功后释放失败会包装 Rust 借用错误', async () => {
    const borrowError = new Error('recursive use of an object detected which would lead to unsafe aliasing in rust')
    mocks.computeParameters.mockReturnValue(Float32Array.from({ length: 21 }, (_, i) => i))
    mocks.free.mockImplementation(() => {
      throw borrowError
    })

    let caught: unknown
    try {
      await optimizeWeights(makeTrainingLogs('A'))
    } catch (error) {
      caught = error
    }

    expect(caught).toMatchObject({ message: '优化器释放资源失败，请刷新页面后重试' })
    expect((caught as Error & { cause?: unknown }).cause).toBe(borrowError)
    expect((caught as Error).message).not.toContain('recursive use')
  })

  it('过滤脏数据：评分越界与间隔为负的记录不进入训练', async () => {
    mocks.computeParameters.mockReturnValue(Float32Array.from({ length: 21 }, (_, i) => i))
    const logs = [
      makeLog('A', 1, 0, 1000),
      makeLog('A', 5, 1, 2000), // 评分越界
      makeLog('B', 3, -1, 3000), // 间隔为负
      makeLog('A', 3, 1, 4000), // A 的有效跨日复习
    ]
    await optimizeWeights(logs)
    const [ratings, deltaTs, lengths] = mocks.computeParameters.mock.calls[0]
    expect(Array.from(ratings as Uint32Array)).toEqual([1, 3])
    expect(Array.from(deltaTs as Uint32Array)).toEqual([0, 1])
    expect(Array.from(lengths as Uint32Array)).toEqual([2])
  })

  it('WASM 初始化失败时抛出中文错误且可重试', async () => {
    mocks.init.mockRejectedValueOnce(new Error('download failed'))
    // 重置模块缓存，拿到未初始化 WASM 的新实例
    vi.resetModules()
    const fresh = await import('./optimizer')
    const logs = makeTrainingLogs('A')
    await expect(fresh.optimizeWeights(logs)).rejects.toThrow(
      '优化器初始化失败：download failed',
    )
    // 缓存已清空，下一次训练会重新尝试初始化
    mocks.init.mockResolvedValueOnce(undefined)
    mocks.initThreadPool.mockResolvedValueOnce(undefined)
    mocks.computeParameters.mockReturnValueOnce(Float32Array.from({ length: 21 }, (_, i) => i))
    await expect(fresh.optimizeWeights(logs)).resolves.toHaveLength(21)
  })
})
