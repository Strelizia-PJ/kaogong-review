import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDb, type ReviewAppDb } from './db'
import { setCurrentUserId } from './current-user'
import { createCategory, createKnowledgePoint, createMistakePoint, createSubject, renameSubject, reviewKnowledgePoint, saveStudyRecord, saveUserSettings } from './repos'
import { getKnowledgePoint, getStats, getSubject, getTrainingLogs, listSubjects } from './queries'
import { clearLocalData } from './clear'

let db: ReviewAppDb
beforeEach(() => {
  db = createDb(`isolation-${crypto.randomUUID()}`)
  setCurrentUserId('user-a')
})
afterEach(async () => {
  setCurrentUserId('local')
  await db.delete()
})

it('其他账号的数据不参与页面、统计或训练，也不能直接修改', async () => {
  const subject = await createSubject(db, 'A', 0)
  const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: 'A', contentMd: '', tags: [] })
  await reviewKnowledgePoint(db, kp.id, 3)
  setCurrentUserId('user-b')
  expect(await listSubjects(db)).toEqual([])
  expect(await getSubject(db, subject.id)).toBeUndefined()
  expect(await getKnowledgePoint(db, kp.id)).toBeUndefined()
  expect(await getTrainingLogs(db)).toEqual([])
  expect((await getStats(db)).totalKnowledgePoints).toBe(0)
  await expect(renameSubject(db, subject.id, 'B')).rejects.toThrow('其他账号')
  expect((await db.subjects.get(subject.id))!.name).toBe('A')
})

it('保留数据登出后仍可离线复习，新增子项继承原账号归属', async () => {
  const subject = await createSubject(db, 'A', 0)
  setCurrentUserId('local')
  expect(await listSubjects(db)).toHaveLength(1)
  const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: 'offline', contentMd: '', tags: [] })
  expect(kp.userId).toBe('user-a')
  await reviewKnowledgePoint(db, kp.id, 3)
  expect(await getTrainingLogs(db)).toHaveLength(1)
})

it('退出并清空时七张表全部清除，设置和学习时长不会残留到下一账号', async () => {
  const subject = await createSubject(db, 'A', 0)
  await createCategory(db, { subjectId: subject.id, name: 'c', sortOrder: 0 })
  const kp = await createKnowledgePoint(db, { subjectId: subject.id, name: 'A', contentMd: '', tags: [] })
  await createMistakePoint(db, { kpId: kp.id, contentMd: '', tags: [] })
  await reviewKnowledgePoint(db, kp.id, 3)
  await saveUserSettings(db, { examDate: '2026-12-27' })
  await saveStudyRecord(db, { dayKey: '2026-10-03', minutes: 60 })
  await db.meta.put({ key: 'sync_cursor', value: 'old' })
  const counts = await clearLocalData(db)
  expect(counts.categories).toBe(1)
  expect(counts.user_settings).toBe(1)
  expect(counts.study_records).toBe(1)
  for (const table of db.tables) expect(await table.count()).toBe(0)
})
