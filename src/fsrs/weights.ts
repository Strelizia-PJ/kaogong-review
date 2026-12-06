import { generatorParameters } from 'ts-fsrs'

/** 与调度器使用同一份当前版本出厂默认值。 */
export const DEFAULT_FSRS_WEIGHTS = generatorParameters().w

export interface WeightComparison {
  index: number
  defaultValue: number | null
  currentValue: number | null
  difference: number | null
}

/** 按展示精度比较，避免 Float32 往返误差被误报为权重调整。 */
export function compareWeights(weights: number[] | null): WeightComparison[] {
  const current = weights ?? DEFAULT_FSRS_WEIGHTS
  const scaled = (value: number | undefined): number | null =>
    value !== undefined && Number.isFinite(value) ? Math.round(value * 10_000) : null

  return Array.from({ length: Math.max(DEFAULT_FSRS_WEIGHTS.length, current.length) }, (_, index) => {
    const baseline = scaled(DEFAULT_FSRS_WEIGHTS[index])
    const value = scaled(current[index])
    return {
      index,
      defaultValue: baseline === null ? null : baseline / 10_000,
      currentValue: value === null ? null : value / 10_000,
      difference: baseline === null || value === null ? null : (value - baseline) / 10_000,
    }
  })
}
