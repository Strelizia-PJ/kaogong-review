import type { Rating } from 'ts-fsrs'
import { createFsrs, createNewCard, reviewCard } from '../fsrs/engine'
import { learningDayDue } from '../utils/datetime'
import { type ReviewAppDb } from './db'
import { getCurrentUserId, isVisibleToCurrentUser } from './current-user'
import { hasFiniteWeights } from '../fsrs/validation'
import { latestStudyRecord } from './study-records'
import type {
  Category,
  KnowledgePoint,
  MistakePoint,
  OutboxEntry,
  ReviewLogRecord,
  StudyRecord,
  Subject,
  UserSettings,
} from './types'

function assertRowAccess(row: { userId: string }): void {
  if (!isVisibleToCurrentUser(row)) throw new Error('当前账号不能修改其他账号的本地数据')
}

function uuid(): string {
  return crypto.randomUUID()
}

function nowIso(): string {
  return new Date().toISOString()
}

async function appendOutbox(
  db: ReviewAppDb,
  table: OutboxEntry['table'],
  rowId: string,
  payload: unknown,
): Promise<void> {
  await db.outbox.add({ table, op: 'upsert', rowId, payload })
}

// ---------- subjects ----------

export async function createSubject(db: ReviewAppDb, name: string, sortOrder: number): Promise<Subject> {
  const now = nowIso()
  const subject: Subject = {
    id: uuid(),
    userId: getCurrentUserId(),
    name,
    sortOrder,
    desiredRetention: 0.9,
    suspended: false,
    deleted: false,
    createdAt: now,
    updatedAt: now,
  }
  await db.transaction('rw', db.subjects, db.outbox, async () => {
    await db.subjects.add(subject)
    await appendOutbox(db, 'subjects', subject.id, subject)
  })
  return subject
}

export interface UpdateSubjectPatch {
  name?: string
  desiredRetention?: number
}

/** 合并编辑科目：只覆写 patch 给出的字段 */
export async function updateSubject(db: ReviewAppDb, id: string, patch: UpdateSubjectPatch): Promise<void> {
  await db.transaction('rw', db.subjects, db.outbox, async () => {
    const subject = await db.subjects.get(id)
    if (!subject) throw new Error(`Subject ${id} not found`)
    assertRowAccess(subject)
    const updated: Subject = { ...subject, ...patch, updatedAt: nowIso() }
    await db.subjects.put(updated)
    await appendOutbox(db, 'subjects', id, updated)
  })
}

/** 改名是合并编辑的特例；UI 仍在引用，保留独立入口 */
export function renameSubject(db: ReviewAppDb, id: string, name: string): Promise<void> {
  return updateSubject(db, id, { name })
}

/** 科目级搁置/恢复 */
export async function setSubjectSuspended(db: ReviewAppDb, id: string, suspended: boolean): Promise<void> {
  await db.transaction('rw', db.subjects, db.outbox, async () => {
    const subject = await db.subjects.get(id)
    if (!subject) throw new Error(`Subject ${id} not found`)
    assertRowAccess(subject)
    const updated: Subject = { ...subject, suspended, updatedAt: nowIso() }
    await db.subjects.put(updated)
    await appendOutbox(db, 'subjects', id, updated)
  })
}

export async function softDeleteSubject(db: ReviewAppDb, id: string): Promise<void> {
  await db.transaction('rw', db.subjects, db.outbox, async () => {
    const subject = await db.subjects.get(id)
    if (!subject) throw new Error(`Subject ${id} not found`)
    assertRowAccess(subject)
    const updated: Subject = { ...subject, deleted: true, updatedAt: nowIso() }
    await db.subjects.put(updated)
    await appendOutbox(db, 'subjects', id, updated)
  })
}

// ---------- categories ----------

export interface CreateCategoryInput {
  subjectId: string
  name: string
  sortOrder: number
}

export async function createCategory(db: ReviewAppDb, input: CreateCategoryInput): Promise<Category> {
  const parent = await db.subjects.get(input.subjectId)
  if (parent) assertRowAccess(parent)
  const now = nowIso()
  const category: Category = {
    id: uuid(),
    userId: parent?.userId ?? getCurrentUserId(),
    subjectId: input.subjectId,
    name: input.name,
    sortOrder: input.sortOrder,
    deleted: false,
    createdAt: now,
    updatedAt: now,
  }
  await db.transaction('rw', db.categories, db.outbox, async () => {
    await db.categories.add(category)
    await appendOutbox(db, 'categories', category.id, category)
  })
  return category
}

export async function renameCategory(db: ReviewAppDb, id: string, name: string): Promise<void> {
  await db.transaction('rw', db.categories, db.outbox, async () => {
    const category = await db.categories.get(id)
    if (!category) throw new Error(`Category ${id} not found`)
    assertRowAccess(category)
    const updated: Category = { ...category, name, updatedAt: nowIso() }
    await db.categories.put(updated)
    await appendOutbox(db, 'categories', id, updated)
  })
}

/**
 * 软删子类：同事务先把该子类下未删知识点的 categoryId 置 null
 * （逐行 put + outbox 快照），已删知识点不动，最后软删子类本身。
 */
export async function softDeleteCategory(db: ReviewAppDb, id: string): Promise<void> {
  await db.transaction('rw', db.categories, db.knowledge_points, db.outbox, async () => {
    const category = await db.categories.get(id)
    if (!category) throw new Error(`Category ${id} not found`)
    assertRowAccess(category)
    const members = await db.knowledge_points
      .toCollection()
      .filter((kp) => !kp.deleted && kp.categoryId === id)
      .toArray()
    for (const kp of members) {
      const detached: KnowledgePoint = { ...kp, categoryId: null, updatedAt: nowIso() }
      await db.knowledge_points.put(detached)
      await appendOutbox(db, 'knowledge_points', kp.id, detached)
    }
    const deleted: Category = { ...category, deleted: true, updatedAt: nowIso() }
    await db.categories.put(deleted)
    await appendOutbox(db, 'categories', id, deleted)
  })
}

// ---------- knowledge_points ----------

export interface CreateKnowledgePointInput {
  subjectId: string
  /** 所属二级子类，缺省为未分类 */
  categoryId?: string | null
  name: string
  contentMd: string
  tags: string[]
}

export async function createKnowledgePoint(
  db: ReviewAppDb,
  input: CreateKnowledgePointInput,
): Promise<KnowledgePoint> {
  const parent = await db.subjects.get(input.subjectId)
  if (parent) assertRowAccess(parent)
  const now = new Date()
  const card = createNewCard(now)
  const kp: KnowledgePoint = {
    id: uuid(),
    userId: parent?.userId ?? getCurrentUserId(),
    subjectId: input.subjectId,
    categoryId: input.categoryId ?? null,
    name: input.name,
    contentMd: input.contentMd,
    tags: input.tags,
    card,
    due: card.due.toISOString(),
    suspended: false,
    deleted: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }
  await db.transaction('rw', db.knowledge_points, db.outbox, async () => {
    await db.knowledge_points.add(kp)
    await appendOutbox(db, 'knowledge_points', kp.id, kp)
  })
  return kp
}

export interface UpdateKnowledgePointPatch {
  name?: string
  contentMd?: string
  tags?: string[]
  categoryId?: string | null
}

export async function updateKnowledgePoint(
  db: ReviewAppDb,
  id: string,
  patch: UpdateKnowledgePointPatch,
): Promise<void> {
  await db.transaction('rw', db.knowledge_points, db.outbox, async () => {
    const kp = await db.knowledge_points.get(id)
    if (!kp) throw new Error(`KnowledgePoint ${id} not found`)
    assertRowAccess(kp)
    const updated: KnowledgePoint = { ...kp, ...patch, updatedAt: nowIso() }
    await db.knowledge_points.put(updated)
    await appendOutbox(db, 'knowledge_points', id, updated)
  })
}

export async function softDeleteKnowledgePoint(db: ReviewAppDb, id: string): Promise<void> {
  await db.transaction('rw', db.knowledge_points, db.outbox, async () => {
    const kp = await db.knowledge_points.get(id)
    if (!kp) throw new Error(`KnowledgePoint ${id} not found`)
    assertRowAccess(kp)
    const updated: KnowledgePoint = { ...kp, deleted: true, updatedAt: nowIso() }
    await db.knowledge_points.put(updated)
    await appendOutbox(db, 'knowledge_points', id, updated)
  })
}

/** 知识点级搁置/恢复 */
export async function setKnowledgePointSuspended(
  db: ReviewAppDb,
  id: string,
  suspended: boolean,
): Promise<void> {
  await db.transaction('rw', db.knowledge_points, db.outbox, async () => {
    const kp = await db.knowledge_points.get(id)
    if (!kp) throw new Error(`KnowledgePoint ${id} not found`)
    assertRowAccess(kp)
    const updated: KnowledgePoint = { ...kp, suspended, updatedAt: nowIso() }
    await db.knowledge_points.put(updated)
    await appendOutbox(db, 'knowledge_points', id, updated)
  })
}

/**
 * 重置知识点复习进度：只把 FSRS 调度状态归零——card 换回全新卡（due=重置时刻，
 * 不做学习日归一，重置语义就是现在可复习），立即回到复习队列；
 * review_logs / mistake_points / suspended / deleted / 内容字段均不动，历史统计不受影响。
 * 不存在或已软删的知识点直接跳过（幂等无副作用）。
 */
export async function resetKnowledgePointProgress(db: ReviewAppDb, kpId: string): Promise<void> {
  await db.transaction('rw', [db.knowledge_points, db.outbox], async () => {
    const kp = await db.knowledge_points.get(kpId)
    if (!kp || kp.deleted) return
    assertRowAccess(kp)
    const now = new Date()
    const card = createNewCard(now)
    const updated: KnowledgePoint = {
      ...kp,
      card,
      due: card.due.toISOString(),
      updatedAt: now.toISOString(),
    }
    await db.knowledge_points.put(updated)
    await appendOutbox(db, 'knowledge_points', kpId, updated)
  })
}

// ---------- user_settings ----------

/** 内存默认设置（未落库）：无行时读到的视图 */
function defaultUserSettings(userId: string): UserSettings {
  return {
    id: '',
    userId,
    fsrsWeights: null,
    weightsUpdatedAt: null,
    examDate: null,
    createdAt: '',
    updatedAt: '',
  }
}

/** 读当前用户设置；无行则返回内存默认，不落库 */
export async function getUserSettings(db: ReviewAppDb): Promise<UserSettings> {
  const userId = getCurrentUserId()
  const row = await db.user_settings.where('userId').equals(userId).first()
  return row ?? defaultUserSettings(userId)
}

export interface SaveUserSettingsInput {
  /** 只传该字段时才覆写权重并前进 weightsUpdatedAt，未传则保留原值 */
  fsrsWeights?: number[] | null
  /** 只传该字段时才覆写考试日期，未传则保留原值 */
  examDate?: string | null
}

/**
 * 保存当前用户设置（patch 合并语义：只覆写 input 给出的字段，其余保留原值；
 * 无现有行则以默认值合并首建，主键恒等于 userId——一行/用户不变量，多端同账号恒定
 * 同主键，云端 upsert onConflict:'id' 才不会撞 user_id 唯一约束），upsert + outbox。
 */
export async function saveUserSettings(
  db: ReviewAppDb,
  input: SaveUserSettingsInput,
): Promise<UserSettings> {
  if (input.fsrsWeights != null && !hasFiniteWeights(input.fsrsWeights)) throw new Error('FSRS 权重必须是有限数值')
  const userId = getCurrentUserId()
  return await db.transaction('rw', db.user_settings, db.outbox, async () => {
    const existing = await db.user_settings.where('userId').equals(userId).first()
    const now = nowIso()
    const weightsGiven = input.fsrsWeights !== undefined
    const updated: UserSettings = existing
      ? {
          ...existing,
          fsrsWeights: weightsGiven ? (input.fsrsWeights ?? null) : existing.fsrsWeights,
          examDate: input.examDate !== undefined ? input.examDate : existing.examDate,
          weightsUpdatedAt: weightsGiven ? now : existing.weightsUpdatedAt,
          updatedAt: now,
        }
      : {
          id: userId,
          userId,
          fsrsWeights: input.fsrsWeights ?? null,
          examDate: input.examDate ?? null,
          weightsUpdatedAt: weightsGiven ? now : null,
          createdAt: now,
          updatedAt: now,
        }
    await db.user_settings.put(updated)
    await appendOutbox(db, 'user_settings', updated.id, updated)
    return updated
  })
}

// ---------- mistake_points ----------

export interface CreateMistakePointInput {
  contentMd: string
  tags: string[]
  kpId: string | null
}

export async function createMistakePoint(
  db: ReviewAppDb,
  input: CreateMistakePointInput,
): Promise<MistakePoint> {
  const parent = input.kpId ? await db.knowledge_points.get(input.kpId) : undefined
  if (parent) assertRowAccess(parent)
  const now = nowIso()
  const mistake: MistakePoint = {
    id: uuid(),
    userId: parent?.userId ?? getCurrentUserId(),
    kpId: input.kpId,
    contentMd: input.contentMd,
    tags: input.tags,
    errorCount: 1,
    deleted: false,
    createdAt: now,
    updatedAt: now,
  }
  await db.transaction('rw', db.mistake_points, db.outbox, async () => {
    await db.mistake_points.add(mistake)
    await appendOutbox(db, 'mistake_points', mistake.id, mistake)
  })
  return mistake
}

export interface UpdateMistakePointPatch {
  contentMd?: string
  tags?: string[]
  kpId?: string | null
}

export async function updateMistakePoint(
  db: ReviewAppDb,
  id: string,
  patch: UpdateMistakePointPatch,
): Promise<void> {
  await db.transaction('rw', db.mistake_points, db.outbox, async () => {
    const mistake = await db.mistake_points.get(id)
    if (!mistake) throw new Error(`MistakePoint ${id} not found`)
    assertRowAccess(mistake)
    const updated: MistakePoint = { ...mistake, ...patch, updatedAt: nowIso() }
    await db.mistake_points.put(updated)
    await appendOutbox(db, 'mistake_points', id, updated)
  })
}

export async function softDeleteMistakePoint(db: ReviewAppDb, id: string): Promise<void> {
  await db.transaction('rw', db.mistake_points, db.outbox, async () => {
    const mistake = await db.mistake_points.get(id)
    if (!mistake) throw new Error(`MistakePoint ${id} not found`)
    assertRowAccess(mistake)
    const updated: MistakePoint = { ...mistake, deleted: true, updatedAt: nowIso() }
    await db.mistake_points.put(updated)
    await appendOutbox(db, 'mistake_points', id, updated)
  })
}

/** delta 只能是 +1 或 -1，errorCount 下限 0，不允许为负 */
export async function adjustMistakeCount(db: ReviewAppDb, id: string, delta: 1 | -1): Promise<void> {
  await db.transaction('rw', db.mistake_points, db.outbox, async () => {
    const mistake = await db.mistake_points.get(id)
    if (!mistake) throw new Error(`MistakePoint ${id} not found`)
    assertRowAccess(mistake)
    const updated: MistakePoint = {
      ...mistake,
      errorCount: Math.max(0, mistake.errorCount + delta),
      updatedAt: nowIso(),
    }
    await db.mistake_points.put(updated)
    await appendOutbox(db, 'mistake_points', id, updated)
  })
}

// ---------- study_records（每日学习时长） ----------

/** 读某天的学习时长记录；无记录或已删除返回 undefined */
export async function getStudyRecordByDay(
  db: ReviewAppDb,
  dayKey: string,
): Promise<StudyRecord | undefined> {
  const rows = await db.study_records
    .where('dayKey')
    .equals(dayKey)
    .and((record) => isVisibleToCurrentUser(record) && !record.deleted)
    .toArray()
  return latestStudyRecord(rows)
}

/**
 * 记录某天学习总时长：已有行则复用最新行的 id 并覆盖 minutes，
 * 历史重复行由读取层按 updatedAt 取最新值，不累加；
 * 无则新建。minutes 必须为 1-1440 的整数，否则抛错。
 */
export async function saveStudyRecord(
  db: ReviewAppDb,
  input: { dayKey: string; minutes: number },
): Promise<StudyRecord> {
  const { dayKey, minutes } = input
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new Error(`学习时长须为 1-1440 的整数分钟，收到 ${minutes}`)
  }
  const userId = getCurrentUserId()
  return await db.transaction('rw', db.study_records, db.outbox, async () => {
    const rows = await db.study_records
      .where('userId')
      .equals(userId)
      .and((record) => record.dayKey === dayKey)
      .toArray()
    const existing = latestStudyRecord(rows)
    const now = nowIso()
    const record: StudyRecord = existing
      ? // 复用原行保 id 不变（云端 upsert 同 id）；对软删行显式重录即复活
        { ...existing, minutes, deleted: false, updatedAt: now }
      : { id: uuid(), userId, dayKey, minutes, deleted: false, createdAt: now, updatedAt: now }
    await db.study_records.put(record)
    await appendOutbox(db, 'study_records', record.id, record)
    return record
  })
}

// ---------- review_logs + 复习引擎合流 ----------

/**
 * 单事务完成：按科目参数化 FSRS（科目 desiredRetention 缺省 0.9 + 全局 fsrsWeights）、
 * 卡片推进、日志落库、outbox 两笔（kp 更新 + 新日志）。
 */
export async function reviewKnowledgePoint(
  db: ReviewAppDb,
  kpId: string,
  rating: Rating,
  now: Date = new Date(),
): Promise<void> {
  await db.transaction(
    'rw',
    [db.knowledge_points, db.subjects, db.user_settings, db.review_logs, db.outbox],
    async () => {
      const kp = await db.knowledge_points.get(kpId)
      if (!kp) throw new Error(`KnowledgePoint ${kpId} not found`)
      assertRowAccess(kp)
      const subject = await db.subjects.get(kp.subjectId)
      const settings = await getUserSettings(db)
      const scheduler = createFsrs(subject?.desiredRetention ?? 0.9, settings.fsrsWeights)
      const { card, log } = reviewCard(kp.card, rating, now, scheduler)
      // FSRS 的间隔计算只依赖 last_review（log.review）与 stability，due 是输出值：
      // 写回前按学习日边界归一（本地 04:00 起算一天），深夜复习不把到期钟点推迟到次日同一时刻
      card.due = learningDayDue(now, card.scheduled_days)
      const updated: KnowledgePoint = {
        ...kp,
        card,
        due: card.due.toISOString(),
        updatedAt: now.toISOString(),
      }
      await db.knowledge_points.put(updated)
      const record: ReviewLogRecord = {
        id: uuid(),
        userId: kp.userId,
        kpId,
        rating,
        log,
        reviewedAt: now.toISOString(),
      }
      await db.review_logs.add(record)
      await appendOutbox(db, 'knowledge_points', kpId, updated)
      await appendOutbox(db, 'review_logs', record.id, record)
    },
  )
}
