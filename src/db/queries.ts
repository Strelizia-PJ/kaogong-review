import { endOfTodayLocal, startOfTodayLocal, toLocalDateKey } from '../utils/datetime'
import type { ReviewAppDb } from './db'
import type { Category, KnowledgePoint, MistakePoint, ReviewLogRecord, StudyRecord, Subject } from './types'
import { isVisibleToCurrentUser } from './current-user'
import { isTrainingLog } from '../fsrs/validation'
import { latestStudyRecord } from './study-records'

export interface Stats {
  /** 今日待复习数（今天到期队列长度） */
  dueToday: number
  /** 今日（本地时区）已复习知识点数：按 (知识点, 本地日) 去重，多端同步重复日志只计一次 */
  reviewedToday: number
  totalKnowledgePoints: number
  /** 累计复习次数 = 去重后的卡日数（同上按 (知识点, 本地日) 去重） */
  totalReviews: number
}

/** 搁置科目的 id 集合（科目数据量小，内存过滤即可） */
async function suspendedSubjectIds(db: ReviewAppDb): Promise<Set<string>> {
  const rows = await db.subjects.filter((subject) => isVisibleToCurrentUser(subject) && subject.suspended === true).toArray()
  return new Set(rows.map((subject) => subject.id))
}

/** djb2 32 位 hash + murmur3 fmix32 雪崩收尾：为复习洗牌派生稳定排序键 */
function hashInt(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) + s.charCodeAt(i)) | 0
  return fmix32(h >>> 0)
}

/** murmur3 fmix32 雪崩收尾：djb2 线性使换日等于全体键平移同一常量（同环序换切点），
 * 相邻学习日常以高概率同序；收尾彻底重散后跨日重洗才真正独立 */
function fmix32(x: number): number {
  x ^= x >>> 16
  x = Math.imul(x, 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return x >>> 0
}

/** 学习日日期键：凌晨 0-4 点归属前一学习日（与 learningDayDue 同口径），跨午夜不触发重洗 */
function learningDayKey(now: Date): string {
  const d = new Date(now)
  if (d.getHours() < 4) d.setDate(d.getDate() - 1)
  return toLocalDateKey(d)
}

/**
 * 当前到期队列：未删除、未搁置（自身及所属科目）且 due <= now（复习页逐条消费）。
 * 顺序按「学习日 + 卡片 id」hash 排序键打乱：同一天内每次刷新顺序固定——
 * 复习页 30 秒心跳与评分刷新不换当前卡，队列缩短后剩余相对顺序不变；
 * 跨学习日自动重洗一轮，凌晨 0-4 点与前一晚同属一个学习日。
 */
export async function getDueQueue(db: ReviewAppDb, now: Date = new Date()): Promise<KnowledgePoint[]> {
  const suspended = await suspendedSubjectIds(db)
  const items = await db.knowledge_points
    .where('due')
    .belowOrEqual(now.toISOString())
    .and((kp) => isVisibleToCurrentUser(kp) && !kp.deleted && kp.suspended !== true && !suspended.has(kp.subjectId))
    .toArray()
  const dayKey = learningDayKey(now)
  const keyOf = (id: string) => hashInt(`${dayKey}:${id}`)
  return items.sort((a, b) => keyOf(a.id) - keyOf(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** 今日稍后到期数：now < due < 本地明天 00:00，未删除且未搁置（复习页等待态计数） */
export async function getLaterTodayCount(db: ReviewAppDb, now: Date = new Date()): Promise<number> {
  const cutoff = endOfTodayLocal().toISOString()
  const suspended = await suspendedSubjectIds(db)
  return db.knowledge_points
    .where('due')
    .between(now.toISOString(), cutoff, false, false)
    .and((kp) => isVisibleToCurrentUser(kp) && !kp.deleted && kp.suspended !== true && !suspended.has(kp.subjectId))
    .count()
}

export async function getStats(db: ReviewAppDb): Promise<Stats> {
  const suspended = await suspendedSubjectIds(db)
  const startIso = startOfTodayLocal().toISOString()
  const endIso = endOfTodayLocal().toISOString()
  const [dueToday, reviewedToday, totalKnowledgePoints, totalReviews] = await Promise.all([
    // dueToday 口径保持「今日应完成」：due < 本地明天 00:00，不随时刻推进而减少
    db.knowledge_points
      .where('due')
      .below(endIso)
      .and((kp) => isVisibleToCurrentUser(kp) && !kp.deleted && kp.suspended !== true && !suspended.has(kp.subjectId))
      .count(),
    // 按 (知识点, 本地日) 去重——多端同步产生的重复日志只计一次（区间在单个本地日内，按 kpId 去重等价）
    db.review_logs
      .where('reviewedAt')
      .between(startIso, endIso, true, false)
      .and(isVisibleToCurrentUser)
      .toArray()
      .then((logs) => new Set(logs.map((log) => log.kpId)).size),
    db.knowledge_points.filter((kp) => isVisibleToCurrentUser(kp) && !kp.deleted).count(),
    // 累计复习次数 = 按 (知识点, 本地日) 去重后的卡日数；个人应用数据量小，全表遍历可接受
    db.review_logs.filter(isVisibleToCurrentUser).toArray().then((logs) => {
      const seen = new Set<string>()
      for (const log of logs) seen.add(`${log.kpId}|${toLocalDateKey(new Date(log.reviewedAt))}`)
      return seen.size
    }),
  ])
  return {
    dueToday,
    reviewedToday,
    totalKnowledgePoints,
    totalReviews,
  }
}

/** 每日复习计数（本地日）：reviewedAt >= since 的日志一次遍历分桶，键为 'YYYY-MM-DD'；
 * 按 (知识点, 本地日) 去重——多端同步产生的重复日志只计一次 */
export async function getReviewCountsByDay(
  db: ReviewAppDb,
  sinceLocalDate: Date,
): Promise<Record<string, number>> {
  const dayKps = new Map<string, Set<string>>()
  await db.review_logs
    .where('reviewedAt')
    .aboveOrEqual(sinceLocalDate.toISOString())
    .and(isVisibleToCurrentUser)
    .each((record) => {
      const key = toLocalDateKey(new Date(record.reviewedAt))
      const kps = dayKps.get(key) ?? new Set<string>()
      kps.add(record.kpId)
      dayKps.set(key, kps)
    })
  const counts: Record<string, number> = {}
  for (const [key, kps] of dayKps) counts[key] = kps.size
  return counts
}

/** 每日学习总时长：同一天只取最后修改的可见记录；历史重复行不累加。 */
export async function getStudyMinutesByDay(
  db: ReviewAppDb,
  sinceDayKey: string,
): Promise<Record<string, number>> {
  const minutes: Record<string, number> = {}
  const latestByDay = new Map<string, StudyRecord>()
  await db.study_records
    .where('dayKey')
    .aboveOrEqual(sinceDayKey)
    .and((record) => isVisibleToCurrentUser(record) && !record.deleted)
    .each((record) => {
      const previous = latestByDay.get(record.dayKey)
      latestByDay.set(record.dayKey, latestStudyRecord(previous ? [previous, record] : [record])!)
    })
  for (const [dayKey, record] of latestByDay) minutes[dayKey] = record.minutes
  return minutes
}

/** 科目下的子类列表：未删除，按 sortOrder 升序 */
export function getCategories(db: ReviewAppDb, subjectId: string): Promise<Category[]> {
  return db.categories
    .where('subjectId')
    .equals(subjectId)
    .and((category) => isVisibleToCurrentUser(category) && !category.deleted)
    .sortBy('sortOrder')
}

export function listSubjects(db: ReviewAppDb): Promise<Subject[]> {
  // sortOrder 未建索引（见 db schema），数据量小，内存排序即可
  return db.subjects
    .toCollection()
    .and((subject) => isVisibleToCurrentUser(subject) && !subject.deleted)
    .sortBy('sortOrder')
}

export function listKnowledgePoints(db: ReviewAppDb, subjectId?: string): Promise<KnowledgePoint[]> {
  const collection = subjectId
    ? db.knowledge_points.where('subjectId').equals(subjectId)
    : db.knowledge_points.toCollection()
  return collection
    .and((kp) => isVisibleToCurrentUser(kp) && !kp.deleted)
    .sortBy('createdAt')
}

export async function getKnowledgePoint(db: ReviewAppDb, id: string): Promise<KnowledgePoint | undefined> {
  const kp = await db.knowledge_points.get(id)
  return kp && isVisibleToCurrentUser(kp) && !kp.deleted ? kp : undefined
}

export interface ListMistakePointsOptions {
  kpId?: string
  includeDeleted?: boolean
}

export function listMistakePoints(
  db: ReviewAppDb,
  { kpId, includeDeleted = false }: ListMistakePointsOptions = {},
): Promise<MistakePoint[]> {
  const collection = kpId
    ? db.mistake_points.where('kpId').equals(kpId)
    : db.mistake_points.toCollection()
  return collection
    .and((mistake) => isVisibleToCurrentUser(mistake) && (includeDeleted || !mistake.deleted))
    .sortBy('createdAt')
}

export async function getSubject(db: ReviewAppDb, id: string): Promise<Subject | undefined> {
  const row = await db.subjects.get(id)
  return row && isVisibleToCurrentUser(row) && !row.deleted ? row : undefined
}

export async function getMistakePoint(db: ReviewAppDb, id: string): Promise<MistakePoint | undefined> {
  const row = await db.mistake_points.get(id)
  return row && isVisibleToCurrentUser(row) && !row.deleted ? row : undefined
}

export function getTrainingLogs(db: ReviewAppDb): Promise<ReviewLogRecord[]> {
  return db.review_logs.filter((log) => isVisibleToCurrentUser(log) && isTrainingLog(log)).toArray()
}
