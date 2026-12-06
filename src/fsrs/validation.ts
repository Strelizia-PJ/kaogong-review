import type { ReviewLogRecord } from '../db/types'

/** 同一套校验用于训练门槛和 WASM 输入，避免统计了不能训练的记录。 */
export function isTrainingLog(record: ReviewLogRecord): boolean {
  return typeof record?.kpId === 'string' && record.kpId.length > 0
    && typeof record.reviewedAt === 'string' && Number.isFinite(Date.parse(record.reviewedAt))
    && Number.isInteger(record.rating) && record.rating >= 1 && record.rating <= 4
    && Number.isInteger(record.log?.elapsed_days)
    && record.log.elapsed_days >= 0 && record.log.elapsed_days <= 0xffff_ffff
}

export function hasFiniteWeights(weights: unknown): weights is number[] {
  return Array.isArray(weights) && weights.length > 0 && weights.every((value) => typeof value === 'number' && Number.isFinite(value))
}
