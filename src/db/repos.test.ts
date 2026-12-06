import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Rating, State } from '../fsrs/engine'
import { setCurrentUserId } from './current-user'
import { createDb, type ReviewAppDb } from './db'
import {
  adjustMistakeCount,
  createCategory,
  createKnowledgePoint,
  createMistakePoint,
  createSubject,
  getStudyRecordByDay,
  getUserSettings,
  renameCategory,
  renameSubject,
  resetKnowledgePointProgress,
  reviewKnowledgePoint,
  saveStudyRecord,
  saveUserSettings,
  setKnowledgePointSuspended,
  setSubjectSuspended,
  softDeleteCategory,
  softDeleteKnowledgePoint,
  softDeleteMistakePoint,
  softDeleteSubject,
  updateKnowledgePoint,
  updateMistakePoint,
  updateSubject,
} from './repos'
import { getDueQueue, getKnowledgePoint, listKnowledgePoints, listMistakePoints, listSubjects } from './queries'
import type { Category, KnowledgePoint, MistakePoint, OutboxEntry, StudyRecord, Subject, UserSettings } from './types'

let db: ReviewAppDb

beforeEach(() => {
  setCurrentUserId('local')
  db = createDb(`test-repos-${Math.random().toString(36).slice(2)}`)
})

afterEach(() => {
  setCurrentUserId('local')
  vi.useRealTimers()
})

function outboxOf(entries: OutboxEntry[], table: OutboxEntry['table']): OutboxEntry[] {
  return entries.filter((entry) => entry.table === table)
}

describe('repos 创建与 outbox', () => {
  it('创建科目/知识点/易错点后 outbox 各有一笔，payload 为完整行快照', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '极限',
      contentMd: '# 极限\n$\\lim_{x\\to 0}$',
      tags: ['calculus'],
    })
    const mistake = await createMistakePoint(db, {
      contentMd: '符号写反',
      tags: ['careless'],
      kpId: kp.id,
    })

    expect(subject.userId).toBe('local')
    expect(subject.deleted).toBe(false)
    expect(kp.due).toBe(kp.card.due.toISOString())
    expect(kp.deleted).toBe(false)
    expect(mistake.errorCount).toBe(1)
    expect(mistake.kpId).toBe(kp.id)

    const entries = await db.outbox.toArray()
    expect(entries).toHaveLength(3)

    const [subjectEntry] = outboxOf(entries, 'subjects')
    expect(subjectEntry?.op).toBe('upsert')
    expect(subjectEntry?.rowId).toBe(subject.id)
    expect(subjectEntry?.payload).toEqual<Subject>(subject)

    const [kpEntry] = outboxOf(entries, 'knowledge_points')
    expect(kpEntry?.rowId).toBe(kp.id)
    expect(kpEntry?.payload).toEqual<KnowledgePoint>(kp)

    const [mistakeEntry] = outboxOf(entries, 'mistake_points')
    expect(mistakeEntry?.rowId).toBe(mistake.id)
    expect(mistakeEntry?.payload).toEqual<MistakePoint>(mistake)
  })

  it('v2 新列默认值经 createSubject/createKnowledgePoint 落库，categoryId 可显式指定', async () => {
    const subject = await createSubject(db, '数学', 0)
    expect(subject.desiredRetention).toBe(0.9)
    expect(subject.suspended).toBe(false)

    const kpPlain = await createKnowledgePoint(db, { subjectId: subject.id, name: 'a', contentMd: '', tags: [] })
    expect(kpPlain.categoryId).toBeNull()
    expect(kpPlain.suspended).toBe(false)

    const kpCategorized = await createKnowledgePoint(db, {
      subjectId: subject.id,
      categoryId: 'cat-1',
      name: 'b',
      contentMd: '',
      tags: [],
    })
    expect(kpCategorized.categoryId).toBe('cat-1')
  })

  it('更新科目/知识点/易错点后 outbox 追加新快照，updatedAt 前进且 card 不动', async () => {
    const subject = await createSubject(db, '旧名', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '旧名',
      contentMd: '旧内容',
      tags: [],
    })
    const mistake = await createMistakePoint(db, { contentMd: '旧内容', tags: [], kpId: null })

    await renameSubject(db, subject.id, '新名')
    await updateKnowledgePoint(db, kp.id, { name: '新名', contentMd: '新内容', tags: ['a', 'b'] })
    await updateMistakePoint(db, mistake.id, { contentMd: '新内容', kpId: kp.id })

    const renamed = await db.subjects.get(subject.id)
    expect(renamed?.name).toBe('新名')
    expect(Date.parse(renamed!.updatedAt)).toBeGreaterThanOrEqual(Date.parse(renamed!.createdAt))

    const updatedKp = await db.knowledge_points.get(kp.id)
    expect(updatedKp?.name).toBe('新名')
    expect(updatedKp?.contentMd).toBe('新内容')
    expect(updatedKp?.tags).toEqual(['a', 'b'])
    expect(updatedKp?.card).toEqual(kp.card) // patch 不动 card
    expect(updatedKp?.due).toBe(kp.due)

    const updatedMistake = await db.mistake_points.get(mistake.id)
    expect(updatedMistake?.kpId).toBe(kp.id)

    const entries = await db.outbox.toArray()
    expect(entries).toHaveLength(6)
    expect(outboxOf(entries, 'subjects')).toHaveLength(2)
    expect(outboxOf(entries, 'knowledge_points')).toHaveLength(2)
    expect(outboxOf(entries, 'mistake_points')).toHaveLength(2)
  })
})

describe('adjustMistakeCount', () => {
  it('+1,+1,-1 计数正确，每次调整都写 outbox', async () => {
    const mistake = await createMistakePoint(db, { contentMd: 'm', tags: [], kpId: null })

    await adjustMistakeCount(db, mistake.id, 1)
    await adjustMistakeCount(db, mistake.id, 1)
    await adjustMistakeCount(db, mistake.id, -1)

    const after = await db.mistake_points.get(mistake.id)
    expect(after?.errorCount).toBe(2)
    const entries = await db.outbox.toArray()
    expect(outboxOf(entries, 'mistake_points')).toHaveLength(4) // 创建 1 + 调整 3
  })

  it('到 0 后继续 -1 仍为 0，不为负', async () => {
    const mistake = await createMistakePoint(db, { contentMd: 'm', tags: [], kpId: null })

    await adjustMistakeCount(db, mistake.id, -1)
    await adjustMistakeCount(db, mistake.id, -1)

    const after = await db.mistake_points.get(mistake.id)
    expect(after?.errorCount).toBe(0)
  })
})

describe('软删除与查询可见性', () => {
  it('软删除后列表/get 不可见，getDueQueue 不含，行内 deleted=true 且 outbox 有新快照', async () => {
    const subject = await createSubject(db, '英语', 0)
    const kpDeleted = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '已删',
      contentMd: '',
      tags: [],
    })
    const kpKept = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '保留',
      contentMd: '',
      tags: [],
    })
    const mistakeOfDeleted = await createMistakePoint(db, { contentMd: 'm', tags: [], kpId: kpDeleted.id })

    // 新建卡 due=创建时刻，均应进入今日队列（队列按学习日 hash 打乱，只断言集合）
    expect((await getDueQueue(db)).map((kp) => kp.id).sort()).toEqual(
      [kpDeleted.id, kpKept.id].sort(),
    )

    await softDeleteKnowledgePoint(db, kpDeleted.id)
    await softDeleteSubject(db, subject.id)
    await softDeleteMistakePoint(db, mistakeOfDeleted.id)

    expect((await listSubjects(db))).toEqual([])
    expect((await listKnowledgePoints(db, subject.id)).map((kp) => kp.id)).toEqual([kpKept.id])
    expect(await getKnowledgePoint(db, kpDeleted.id)).toBeUndefined()
    expect(await getKnowledgePoint(db, kpKept.id)).toBeDefined()
    expect((await getDueQueue(db)).map((kp) => kp.id)).toEqual([kpKept.id])
    expect(await listMistakePoints(db)).toEqual([])
    expect(await listMistakePoints(db, { includeDeleted: true })).toHaveLength(1)

    const deletedRow = await db.knowledge_points.get(kpDeleted.id)
    expect(deletedRow?.deleted).toBe(true)
    expect(Date.parse(deletedRow!.updatedAt)).toBeGreaterThanOrEqual(Date.parse(deletedRow!.createdAt))

    const entries = await db.outbox.toArray()
    const kpSnapshots = outboxOf(entries, 'knowledge_points')
    const lastForDeleted = kpSnapshots.filter((entry) => entry.rowId === kpDeleted.id).at(-1)
    expect((lastForDeleted?.payload as KnowledgePoint | undefined)?.deleted).toBe(true)
  })
})

describe('categories', () => {
  it('创建/改名写行 + outbox 快照', async () => {
    const subject = await createSubject(db, '数学', 0)

    const category = await createCategory(db, { subjectId: subject.id, name: '极限', sortOrder: 1 })
    expect(category.userId).toBe('local')
    expect(category.subjectId).toBe(subject.id)
    expect(category.deleted).toBe(false)
    expect((await db.outbox.toArray()).filter((e) => e.table === 'categories')).toHaveLength(1)

    await renameCategory(db, category.id, '导数')
    const renamed = await db.categories.get(category.id)
    expect(renamed?.name).toBe('导数')
    expect(Date.parse(renamed!.updatedAt)).toBeGreaterThanOrEqual(Date.parse(renamed!.createdAt))
    expect((await db.outbox.toArray()).filter((e) => e.table === 'categories')).toHaveLength(2)
    const renameEntry = (await db.outbox.toArray()).filter((e) => e.table === 'categories').at(-1)
    expect((renameEntry?.payload as Category)?.name).toBe('导数')
  })

  it('软删子类：未删成员 categoryId 置空（逐行 outbox），已删成员不动，子类自身软删', async () => {
    const subject = await createSubject(db, '数学', 0)
    const category = await createCategory(db, { subjectId: subject.id, name: '极限', sortOrder: 0 })
    const kpMember = await createKnowledgePoint(db, {
      subjectId: subject.id,
      categoryId: category.id,
      name: '成员',
      contentMd: '',
      tags: [],
    })
    const kpDeletedMember = await createKnowledgePoint(db, {
      subjectId: subject.id,
      categoryId: category.id,
      name: '已删成员',
      contentMd: '',
      tags: [],
    })
    const kpOther = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '未分类',
      contentMd: '',
      tags: [],
    })
    await softDeleteKnowledgePoint(db, kpDeletedMember.id)

    const outboxBefore = (await db.outbox.toArray()).length
    await softDeleteCategory(db, category.id)

    // 未删成员被置空并写 outbox；已删成员保持原 categoryId；未分类行不受影响
    expect((await db.knowledge_points.get(kpMember.id))?.categoryId).toBeNull()
    expect((await db.knowledge_points.get(kpDeletedMember.id))?.categoryId).toBe(category.id)
    expect((await db.knowledge_points.get(kpOther.id))?.categoryId).toBeNull()
    expect((await db.categories.get(category.id))?.deleted).toBe(true)

    const newEntries = (await db.outbox.toArray()).slice(outboxBefore)
    expect(newEntries.filter((e) => e.table === 'categories')).toHaveLength(1) // 仅子类软删快照
    expect(newEntries.filter((e) => e.table === 'knowledge_points')).toHaveLength(1) // 仅成员置空
    const memberEntry = newEntries.find((e) => e.rowId === kpMember.id)
    expect((memberEntry?.payload as KnowledgePoint)?.categoryId).toBeNull()
  })

  it('不存在的子类抛错且不产生写入', async () => {
    await expect(softDeleteCategory(db, 'missing')).rejects.toThrow()
    await expect(renameCategory(db, 'missing', 'x')).rejects.toThrow()
    expect(await db.outbox.count()).toBe(0)
  })
})

describe('两级搁置', () => {
  it('setKnowledgePointSuspended / setSubjectSuspended 更新行并写 outbox 快照', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: '极限', contentMd: '', tags: [] })

    await setKnowledgePointSuspended(db, kp.id, true)
    expect((await db.knowledge_points.get(kp.id))?.suspended).toBe(true)

    await setSubjectSuspended(db, subject.id, true)
    expect((await db.subjects.get(subject.id))?.suspended).toBe(true)

    const entries = await db.outbox.toArray()
    const kpEntry = outboxOf(entries, 'knowledge_points').filter((e) => e.rowId === kp.id).at(-1)
    expect((kpEntry?.payload as KnowledgePoint)?.suspended).toBe(true)
    const subjectEntry = outboxOf(entries, 'subjects').filter((e) => e.rowId === subject.id).at(-1)
    expect((subjectEntry?.payload as Subject)?.suspended).toBe(true)

    // 恢复
    await setKnowledgePointSuspended(db, kp.id, false)
    await setSubjectSuspended(db, subject.id, false)
    expect((await db.knowledge_points.get(kp.id))?.suspended).toBe(false)
    expect((await db.subjects.get(subject.id))?.suspended).toBe(false)
  })
})

describe('updateSubject 合并编辑', () => {
  it('只覆写给出的字段：改 retention 不动 name，改名不动 retention；renameSubject 语义不变', async () => {
    const subject = await createSubject(db, '数学', 0)

    await updateSubject(db, subject.id, { desiredRetention: 0.95 })
    let row = await db.subjects.get(subject.id)
    expect(row?.desiredRetention).toBe(0.95)
    expect(row?.name).toBe('数学')

    await updateSubject(db, subject.id, { name: '高数' })
    row = await db.subjects.get(subject.id)
    expect(row?.name).toBe('高数')
    expect(row?.desiredRetention).toBe(0.95)

    await renameSubject(db, subject.id, '线代')
    row = await db.subjects.get(subject.id)
    expect(row?.name).toBe('线代')
    expect(row?.desiredRetention).toBe(0.95)
  })
})

describe('user_settings', () => {
  it('getUserSettings 无行返回内存默认，不落库', async () => {
    const settings = await getUserSettings(db)
    expect(settings.fsrsWeights).toBeNull()
    expect(settings.weightsUpdatedAt).toBeNull()
    expect(settings.examDate).toBeNull()
    expect(settings.userId).toBe('local')
    expect(await db.user_settings.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('saveUserSettings 首存建行（一行/用户）+ outbox；再存覆写同行', async () => {
    const saved = await saveUserSettings(db, { fsrsWeights: [0.4, 1.1] })
    expect(saved.id).toBeTypeOf('string')
    expect(saved.id).not.toBe('')
    let rows: UserSettings[] = await db.user_settings.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.fsrsWeights).toEqual([0.4, 1.1])
    expect(rows[0]?.weightsUpdatedAt).not.toBeNull()
    expect(outboxOf(await db.outbox.toArray(), 'user_settings')).toHaveLength(1)

    const again = await saveUserSettings(db, { fsrsWeights: null })
    expect(again.id).toBe(saved.id) // 同一行 upsert
    expect(again.createdAt).toBe(saved.createdAt)
    rows = await db.user_settings.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.fsrsWeights).toBeNull()
    expect(Date.parse(rows[0]!.updatedAt)).toBeGreaterThanOrEqual(Date.parse(saved.updatedAt))
    expect(outboxOf(await db.outbox.toArray(), 'user_settings')).toHaveLength(2)
  })

  it('getUserSettings 读回已保存的行', async () => {
    await saveUserSettings(db, { fsrsWeights: [0.5] })
    const settings = await getUserSettings(db)
    expect(settings.fsrsWeights).toEqual([0.5])
  })

  it('saveUserSettings patch 合并：只改 examDate 不动 weights，只改 weights 不动 examDate', async () => {
    // 无现有行时只传 examDate：以默认值合并首建，权重保持出厂（null）
    const first = await saveUserSettings(db, { examDate: '2026-12-20' })
    expect(first.examDate).toBe('2026-12-20')
    expect(first.fsrsWeights).toBeNull()
    expect(first.weightsUpdatedAt).toBeNull()

    // 只改 weights：examDate 保留原值，weightsUpdatedAt 前进
    const second = await saveUserSettings(db, { fsrsWeights: [0.4, 1.1] })
    expect(second.examDate).toBe('2026-12-20')
    expect(second.fsrsWeights).toEqual([0.4, 1.1])
    expect(second.weightsUpdatedAt).not.toBeNull()

    // 只改 examDate：weights 与 weightsUpdatedAt 均保留原值
    const third = await saveUserSettings(db, { examDate: null })
    expect(third.examDate).toBeNull()
    expect(third.fsrsWeights).toEqual([0.4, 1.1])
    expect(third.weightsUpdatedAt).toBe(second.weightsUpdatedAt)
    expect(Date.parse(third.updatedAt)).toBeGreaterThanOrEqual(Date.parse(second.updatedAt))
    expect(outboxOf(await db.outbox.toArray(), 'user_settings')).toHaveLength(3)
  })
})

describe('study_records', () => {
  it('首存建行 + outbox；同日重录保留原 id 只更新 minutes（云端 upsert 同 id 覆盖）', async () => {
    const first = await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 45 })
    expect(first.id).not.toBe('')
    expect(first.userId).toBe('local')
    expect(first.minutes).toBe(45)
    expect(first.deleted).toBe(false)

    const second = await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 90 })
    expect(second.id).toBe(first.id) // 同一天永远同一行
    expect(second.createdAt).toBe(first.createdAt)
    expect(Date.parse(second.updatedAt)).toBeGreaterThanOrEqual(Date.parse(first.updatedAt))
    expect(await db.study_records.count()).toBe(1)
    expect((await getStudyRecordByDay(db, '2026-09-09'))!.minutes).toBe(90)
    expect(outboxOf(await db.outbox.toArray(), 'study_records')).toHaveLength(2)
    const lastEntry = outboxOf(await db.outbox.toArray(), 'study_records').at(-1)!
    expect((lastEntry.payload as StudyRecord).id).toBe(first.id)
  })

  it('不同日各成一行；getStudyRecordByDay 无记录/软删返回 undefined', async () => {
    await saveStudyRecord(db, { dayKey: '2026-09-08', minutes: 30 })
    await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 60 })
    expect(await db.study_records.count()).toBe(2)
    expect((await getStudyRecordByDay(db, '2026-09-08'))!.minutes).toBe(30)
    expect((await getStudyRecordByDay(db, '2026-09-10'))).toBeUndefined()

    // 软删后查询不可见（模式统一保留 deleted 列）
    const row = (await db.study_records.where('dayKey').equals('2026-09-09').first())!
    await db.study_records.put({ ...row, deleted: true })
    expect(await getStudyRecordByDay(db, '2026-09-09')).toBeUndefined()
    // 但同日重录仍复用该行原 id，且显式记录复活为未删除
    const again = await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 20 })
    expect(again.id).toBe(row.id)
    expect(again.deleted).toBe(false)
    expect((await db.study_records.get(row.id))!.minutes).toBe(20)
  })

  it('同用户同日有历史重复行时读取并更新 updatedAt 最新行', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-10T10:00:00.000Z'))
    await db.study_records.bulkPut([
      {
        id: 'a-study-old',
        userId: 'local',
        dayKey: '2026-09-09',
        minutes: 45,
        deleted: false,
        createdAt: '2026-09-09T08:00:00.000Z',
        updatedAt: '2026-09-09T10:00:00.120Z',
      },
      {
        id: 'z-study-latest',
        userId: 'local',
        dayKey: '2026-09-09',
        minutes: 90,
        deleted: false,
        createdAt: '2026-09-09T08:00:00.000Z',
        updatedAt: '2026-09-09T10:00:00.121+00:00',
      },
    ])

    expect((await getStudyRecordByDay(db, '2026-09-09'))?.id).toBe('z-study-latest')
    expect((await getStudyRecordByDay(db, '2026-09-09'))?.minutes).toBe(90)

    const saved = await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 120 })
    expect(saved.id).toBe('z-study-latest')
    expect(saved.minutes).toBe(120)
    expect((await db.study_records.get('a-study-old'))?.minutes).toBe(45)
    expect((await getStudyRecordByDay(db, '2026-09-09'))?.id).toBe('z-study-latest')
    expect((await getStudyRecordByDay(db, '2026-09-09'))?.minutes).toBe(120)
  })

  it('minutes 越界/非整数抛错且不落库不进 outbox', async () => {
    await expect(saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 0 })).rejects.toThrow()
    await expect(saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 1441 })).rejects.toThrow()
    await expect(saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 30.5 })).rejects.toThrow()
    expect(await db.study_records.count()).toBe(0)
    expect(outboxOf(await db.outbox.toArray(), 'study_records')).toHaveLength(0)
  })
})

describe('resetKnowledgePointProgress', () => {
  beforeEach(() => {
    // 只冻结 Date：复习/重置时刻全部确定，且不影响 IndexedDB 异步设施
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 8, 9, 10, 0, 0))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('复习一次后重置：card 归零立即到期，日志/搁置/内容不动，outbox 追加快照', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '极限',
      contentMd: '# 极限',
      tags: ['calculus'],
    })
    await setKnowledgePointSuspended(db, kp.id, true) // 重置不得动搁置标记
    await reviewKnowledgePoint(db, kp.id, Rating.Good, new Date(2026, 8, 9, 10, 5, 0))
    const reviewed = (await db.knowledge_points.get(kp.id))!
    expect(reviewed.card.reps).toBe(1)
    expect(Date.parse(reviewed.due)).toBeGreaterThan(new Date(2026, 8, 9, 10, 5, 0).getTime())
    expect(await db.review_logs.count()).toBe(1)

    vi.setSystemTime(new Date(2026, 8, 9, 11, 0, 0)) // 重置时刻晚于复习时刻
    await resetKnowledgePointProgress(db, kp.id)

    const after = (await db.knowledge_points.get(kp.id))!
    expect(after.card.state).toBe(State.New)
    expect(after.card.reps).toBe(0)
    expect(after.card.lapses).toBe(0)
    expect(after.due).toBe(after.card.due.toISOString())
    // due = 重置时刻 → 立即回到复习队列
    expect(Date.parse(after.due)).toBeLessThanOrEqual(Date.now())
    expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(reviewed.updatedAt))
    // 历史与内容完全不动
    expect(await db.review_logs.count()).toBe(1)
    expect(after.suspended).toBe(true)
    expect(after.deleted).toBe(false)
    expect(after.name).toBe(kp.name)
    expect(after.contentMd).toBe(kp.contentMd)
    expect(after.tags).toEqual(kp.tags)
    const resetEntry = outboxOf(await db.outbox.toArray(), 'knowledge_points')
      .filter((entry) => entry.rowId === kp.id)
      .at(-1)
    expect((resetEntry?.payload as KnowledgePoint | undefined)?.card.reps).toBe(0)
  })

  it('软删的知识点重置为幂等空操作：行不变、不追加 outbox', async () => {
    const subject = await createSubject(db, '数学', 0)
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      name: '已删',
      contentMd: '',
      tags: [],
    })
    await softDeleteKnowledgePoint(db, kp.id)
    const rowBefore = await db.knowledge_points.get(kp.id)
    const outboxBefore = await db.outbox.count()

    await resetKnowledgePointProgress(db, kp.id)

    expect(await db.knowledge_points.get(kp.id)).toEqual(rowBefore)
    expect(await db.outbox.count()).toBe(outboxBefore)
  })
})
