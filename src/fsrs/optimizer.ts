import { generatorParameters } from 'ts-fsrs'
import type { ReviewLogRecord } from '../db/types'
import { hasFiniteWeights, isTrainingLog } from './validation'

/** 训练样本量三档：<100 不可训练；100–399 样本较少；≥400 样本充足 */
export function canOptimize(logCount: number): { ok: boolean; hint: string } {
  if (logCount < 100) {
    return { ok: false, hint: `复习记录还差 ${100 - logCount} 条即可训练（当前 ${logCount} 条）` }
  }
  if (logCount < 400) {
    return { ok: true, hint: '样本较少，结果仅供参考' }
  }
  return { ok: true, hint: '样本充足' }
}

type FsrsBrowser = typeof import('fsrs-browser')

/**
 * WASM 与多线程池只初始化一次，重复训练直接复用
 * （再次调用 initThreadPool 会因 rayon 全局线程池已存在而抛错）。
 */
let wasmInit: Promise<FsrsBrowser> | null = null

function ensureWasm(): Promise<FsrsBrowser> {
  if (typeof window !== 'undefined' && !window.crossOriginIsolated) {
    return Promise.reject(new Error('优化器需要 HTTPS（或 localhost）及 COOP/COEP 跨域隔离响应头'))
  }
  if (!wasmInit) {
    wasmInit = (async () => {
      const mod = await import('fsrs-browser')
      await mod.default()
      await mod.initThreadPool(Math.min(4, Math.max(1, navigator.hardwareConcurrency || 1)))
      return mod
    })().catch((err: unknown) => {
      // 失败后清空缓存，下次训练可重试
      wasmInit = null
      const detail = err instanceof Error ? err.message : String(err)
      throw new Error(`优化器初始化失败：${detail}；请检查网络、浏览器支持及跨域隔离配置`, { cause: err })
    })
  }
  // 超时只结束本次等待，仍复用正在初始化的线程池，避免重复初始化全局 rayon。
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('优化器初始化超时，请稍后重试或刷新页面')), 20_000)
    wasmInit!.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

interface TrainingInput {
  ratings: Uint32Array
  deltaTs: Uint32Array
  /** 每个训练样本的历史长度（computeParameters 按它切分序列） */
  lengths: Uint32Array
}

/** 每次复习对应一个包含此前历史的样本，不能只传每张卡的最终历史。 */
function buildTrainingInput(logs: ReviewLogRecord[]): TrainingInput {
  const sorted = logs.filter(isTrainingLog).sort((a, b) => Date.parse(a.reviewedAt) - Date.parse(b.reviewedAt))
  const groups = new Map<string, { rating: number; deltaT: number }[]>()
  for (const record of sorted) {
    const group = groups.get(record.kpId) ?? []
    group.push({ rating: record.rating, deltaT: record.log.elapsed_days })
    groups.set(record.kpId, group)
  }
  const ratings: number[] = []
  const deltaTs: number[] = []
  const lengths: number[] = []
  for (const group of groups.values()) {
    for (let end = 2; end <= group.length; end++) {
      // 初次学习和同日复习不是长期记忆训练目标，但仍保留在后续样本的历史中。
      if (group[end - 1].deltaT === 0) continue
      lengths.push(end)
      for (let index = 0; index < end; index++) {
        ratings.push(group[index].rating)
        // 备份或过滤脏数据后历史可能不完整，首条作为新的学习起点。
        deltaTs.push(index === 0 ? 0 : group[index].deltaT)
      }
    }
  }
  return {
    ratings: Uint32Array.from(ratings),
    deltaTs: Uint32Array.from(deltaTs),
    lengths: Uint32Array.from(lengths),
  }
}

/**
 * 用本地复习记录训练全局 FSRS 权重。
 * CPU 密集的 computeParameters 是同步调用：进入前先让出主线程，
 * 保证调用方渲染的「训练中」状态已经上屏。
 */
export async function optimizeWeights(logs: ReviewLogRecord[]): Promise<number[]> {
  await new Promise((resolve) => setTimeout(resolve, 30))

  const input = buildTrainingInput(logs)
  if (input.lengths.length === 0) {
    throw new Error('没有可用的跨日复习样本，请积累同一知识点的跨日复习记录后再优化')
  }

  const mod = await ensureWasm()
  // FSRS-6 出厂权重作训练起点（w 与 request_retention 无关）
  const initial = Float32Array.from(generatorParameters().w)

  const trainer = new mod.Fsrs(initial)
  let result: Float32Array
  try {
    // 与应用的「一天一复习」调度一致，关闭短期学习步骤。
    result = trainer.computeParameters(input.ratings, input.deltaTs, input.lengths, null, false)
  } catch (err) {
    throw new Error('训练失败：复习样本可能存在异常，请刷新页面后重试', { cause: err })
  }
  // Rust panic 会留下未释放的借用；此时 free() 会再次抛错并覆盖训练错误。
  // 只有正常返回后才能安全释放实例。
  try {
    trainer.free()
  } catch (err) {
    throw new Error('优化器释放资源失败，请刷新页面后重试', { cause: err })
  }

  const weights = Array.from(result)
  if (weights.length !== initial.length || !hasFiniteWeights(weights)) {
    throw new Error('训练失败：返回的权重数量或数值不符合预期')
  }
  return weights
}
