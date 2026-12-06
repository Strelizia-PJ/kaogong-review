import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type Card,
  type FSRS,
  type Grade,
  type ReviewLog,
} from 'ts-fsrs'
import { hasFiniteWeights } from './validation'

/**
 * 备考场景统一关闭短期学习步骤（enable_short_term: false，ts-fsrs 官方支持的模式）：
 * 同日 1~10 分钟的重现在「一天一复习」节奏下不可用，改为一卡一天最多评分一次，
 * 遗忘的卡由 FSRS 按重置稳定度给出 ≥1 天的新间隔，明天再见。
 */
const COMMON_PARAMETERS = { enable_short_term: false }

/** FSRS-6 默认参数，desired retention 0.9（reviewCard 未传实例时使用） */
const defaultScheduler = fsrs(generatorParameters({ ...COMMON_PARAMETERS }))

/**
 * 按科目参数创建 FSRS 实例：目标保持率 + 可选 FSRS 权重。
 * ts-fsrs v5 的参数字段为 request_retention / w（以类型定义为准）；
 * weights 为 null 时不传 w，即用库默认权重。
 */
export function createFsrs(desiredRetention: number, weights: number[] | null): FSRS {
  return fsrs(
    generatorParameters({
      request_retention: desiredRetention,
      ...COMMON_PARAMETERS,
      ...(hasFiniteWeights(weights) ? { w: weights } : {}),
    }),
  )
}

export function createNewCard(now: Date = new Date()): Card {
  return createEmptyCard(now)
}

/** 对 card 施加一次评分，返回下一个卡态与原始日志；可传入按科目参数化的实例 */
export function reviewCard(
  card: Card,
  rating: Rating,
  now: Date = new Date(),
  scheduler: FSRS = defaultScheduler,
): { card: Card; log: ReviewLog } {
  if (rating === Rating.Manual) {
    throw new Error('Rating.Manual 不是有效的复习评分')
  }
  const recordLog = scheduler.repeat(card, now)
  return recordLog[rating as Grade]
}

export { Rating, State }
