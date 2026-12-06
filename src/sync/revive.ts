import type { Card, ReviewLog } from 'ts-fsrs'

/**
 * 云端行经 JSON 序列化往返后，Date 字段退化为 ISO 字符串；
 * ts-fsrs 的排程计算要求 Card/Log 内是真实 Date，落库前必须复活（否则复习计算出错）。
 */

/** card.due / card.last_review：ISO 字符串 → Date（已是 Date 时幂等） */
export function reviveCardDates(card: Card): Card {
  return {
    ...card,
    due: new Date(card.due),
    last_review: card.last_review ? new Date(card.last_review) : card.last_review,
  }
}

/** log.due / log.review：ISO 字符串 → Date（已是 Date 时幂等） */
export function reviveLogDates(log: ReviewLog): ReviewLog {
  return {
    ...log,
    due: new Date(log.due),
    review: new Date(log.review),
  }
}
