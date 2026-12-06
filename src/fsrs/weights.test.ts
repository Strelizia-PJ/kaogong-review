import { describe, expect, it } from 'vitest'
import { FSRSAlgorithm, generatorParameters, Rating } from 'ts-fsrs'
import { compareWeights, DEFAULT_FSRS_WEIGHTS } from './weights'

describe('权重对比', () => {
  it('未优化和 Float32 默认值都不会误报调整项', () => {
    expect(compareWeights(null).every((row) => row.difference === 0)).toBe(true)
    expect(compareWeights(Array.from(Float32Array.from(DEFAULT_FSRS_WEIGHTS)))
      .every((row) => row.difference === 0)).toBe(true)
  })

  it('差值与表格展示的四位小数一致，保留增减方向', () => {
    const weights = [...DEFAULT_FSRS_WEIGHTS]
    weights[0] += 0.1234
    weights[1] -= 0.2345
    const rows = compareWeights(weights)
    expect(rows[0].difference).toBe(0.1234)
    expect(rows[1].difference).toBe(-0.2345)
    expect(rows.filter((row) => row.difference !== 0)).toHaveLength(2)
  })

  it('不为缺失或非有限权重编造差值，也保留额外参数', () => {
    const shorter = compareWeights(DEFAULT_FSRS_WEIGHTS.slice(0, -1))
    expect(shorter.at(-1)?.currentValue).toBeNull()
    expect(shorter.at(-1)?.difference).toBeNull()
    const weights = [...DEFAULT_FSRS_WEIGHTS, 1]
    weights[0] = NaN
    const rows = compareWeights(weights)
    expect(rows[0].currentValue).toBeNull()
    expect(rows.at(-1)?.defaultValue).toBeNull()
    expect(rows.at(-1)?.difference).toBeNull()
  })
})

describe('权重说明与当前算法一致', () => {
  it('遗忘曲线权重增大时，间隔方向取决于目标保持率，90% 时不变', () => {
    const modifier = (retention: number, decay: number) => {
      const weights = [...DEFAULT_FSRS_WEIGHTS]
      weights[20] = decay
      return new FSRSAlgorithm(generatorParameters({
        w: weights, request_retention: retention, enable_short_term: false,
      })).interval_modifier
    }
    expect(modifier(0.95, 0.5)).toBeGreaterThan(modifier(0.95, 0.1))
    expect(modifier(0.85, 0.5)).toBeLessThan(modifier(0.85, 0.1))
    expect(modifier(0.9, 0.5)).toBeCloseTo(modifier(0.9, 0.1), 6)
  })

  it('关闭短期复习时，w[17]–w[19] 不影响同日和跨日的记忆更新', () => {
    const adjusted = [...DEFAULT_FSRS_WEIGHTS]
    adjusted[17] = 1
    adjusted[18] = 1
    adjusted[19] = 0.5
    const baseline = new FSRSAlgorithm(generatorParameters({ enable_short_term: false }))
    const changed = new FSRSAlgorithm(generatorParameters({ w: adjusted, enable_short_term: false }))
    const memory = { stability: 10, difficulty: 5 }
    for (const days of [0, 2]) {
      for (const rating of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) {
        expect(changed.next_state(memory, days, rating)).toEqual(baseline.next_state(memory, days, rating))
      }
    }
  })
})
