import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type ReviewAppDb } from './db'
import { setCurrentUserId } from './current-user'
import {
  createCategory,
  createKnowledgePoint,
  createMistakePoint,
  createSubject,
  reviewKnowledgePoint,
  saveStudyRecord,
  saveUserSettings,
} from './repos'
import type { ReviewLogRecord, Subject } from './types'
import { exportBackup, importBackup, type BackupFile } from './backup'

let db: ReviewAppDb

beforeEach(() => {
  db = createDb(`test-backup-${Math.random().toString(36).slice(2)}`)
})

/** 模拟备份文件落盘再读回：Date → JSON 字符串的退化 */
async function exportToPlainFile(): Promise<BackupFile> {
  return JSON.parse(JSON.stringify(await exportBackup(db))) as BackupFile
}

function makeSubject(overrides: Partial<Subject> & { id: string }): Subject {
  return {
    userId: 'local',
    name: '科目',
    sortOrder: 0,
    desiredRetention: 0.9,
    suspended: false,
    deleted: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeLog(id: string): ReviewLogRecord {
  return {
    id,
    userId: 'uid-x',
    kpId: 'kp-1',
    rating: 3,
    log: {
      due: '2026-03-01T00:00:00.000Z',
      stability: 3,
      difficulty: 5,
      elapsed_days: 0,
      last_elapsed_days: 0,
      scheduled_days: 3,
      learning_steps: 0,
      review: '2026-02-01T00:00:00.000Z',
    },
    reviewedAt: '2026-02-01T00:00:00.000Z',
  } as unknown as ReviewLogRecord
}

function emptyTables(): BackupFile['tables'] {
  return {
    subjects: [],
    knowledge_points: [],
    mistake_points: [],
    review_logs: [],
    categories: [],
    user_settings: [],
    study_records: [],
  }
}

describe('exportBackup', () => {
  it('七表全量导出（含软删除行），version=1', async () => {
    const subject = await createSubject(db, '数学', 0)
    const category = await createCategory(db, { subjectId: subject.id, name: '第一章', sortOrder: 0 })
    const removed = await createCategory(db, { subjectId: subject.id, name: '废弃子类', sortOrder: 1 })
    await createKnowledgePoint(db, {
      subjectId: subject.id,
      categoryId: category.id,
      name: '极限',
      contentMd: '# 极限',
      tags: [],
    })
    await createMistakePoint(db, { contentMd: '符号写反', tags: [], kpId: null })
    await saveUserSettings(db, { fsrsWeights: [0.4, 1.2] })
    await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 45 })
    await db.subjects.put({ ...(await db.subjects.get(subject.id))!, deleted: true, updatedAt: '2026-02-01T00:00:00.000Z' })
    await db.categories.put({ ...(await db.categories.get(removed.id))!, deleted: true, updatedAt: '2026-03-01T00:00:00.000Z' })

    const file = await exportToPlainFile()

    expect(file.version).toBe(1)
    expect(file.tables.subjects).toHaveLength(1) // 软删除行也在
    expect(file.tables.subjects[0]!.deleted).toBe(true)
    expect(file.tables.knowledge_points).toHaveLength(1)
    expect(file.tables.mistake_points).toHaveLength(1)
    expect(file.tables.review_logs).toHaveLength(0)
    expect(file.tables.categories).toHaveLength(2) // 软删除子类也在
    // toArray 按主键（uuid）序返回，不依赖插入顺序
    expect(Object.fromEntries(file.tables.categories.map((c) => [c.name, c.deleted]))).toEqual({
      第一章: false,
      废弃子类: true,
    })
    expect(file.tables.user_settings).toHaveLength(1)
    expect(file.tables.study_records).toHaveLength(1)
    expect(file.tables.study_records[0]).toMatchObject({ dayKey: '2026-09-09', minutes: 45 })
    // card 内 Date 已序列化为 ISO 字符串
    expect(typeof (file.tables.knowledge_points[0] as { card: { due: unknown } }).card.due).toBe('string')
  })
})

describe('importBackup', () => {
  it('导出 → 清库 → 导入恢复：七表回来，分类挂靠与设置行 roundtrip，card.due/log.review 复活为 Date，导入行进 outbox', async () => {
    const subject = await createSubject(db, '数学', 0)
    const category = await createCategory(db, { subjectId: subject.id, name: '第一章', sortOrder: 0 })
    const kp = await createKnowledgePoint(db, {
      subjectId: subject.id,
      categoryId: category.id,
      name: '极限',
      contentMd: '# 极限',
      tags: ['calculus'],
    })
    const mistake = await createMistakePoint(db, { contentMd: '符号写反', tags: [], kpId: kp.id })
    await reviewKnowledgePoint(db, kp.id, 3)
    // 复习后再存设置，避免短权重数组触发 FSRS 回退默认参数的告警
    await saveUserSettings(db, { fsrsWeights: [0.4, 1.2] })
    const study = await saveStudyRecord(db, { dayKey: '2026-09-09', minutes: 45 })

    const file = await exportToPlainFile()

    // 模拟换设备/清库后从备份恢复
    await Promise.all([
      db.subjects.clear(),
      db.knowledge_points.clear(),
      db.mistake_points.clear(),
      db.review_logs.clear(),
      db.categories.clear(),
      db.user_settings.clear(),
      db.study_records.clear(),
      db.outbox.clear(),
      db.meta.clear(),
    ])

    const result = await importBackup(db, file)

    expect(result).toEqual({ added: 7, updated: 0 }) // 科目 + 子类 + 知识点 + 易错点 + 设置 + 日志 + 学习时长
    const kpRow = (await db.knowledge_points.get(kp.id))!
    expect(kpRow.card.due).toBeInstanceOf(Date)
    expect(kpRow.due).toBe((kpRow.card.due as Date).toISOString())
    expect(kpRow.categoryId).toBe(category.id) // 分类挂靠恢复
    expect((await db.categories.get(category.id))!.name).toBe('第一章')
    const settings = await db.user_settings.toArray()
    expect(settings).toHaveLength(1)
    expect(settings[0]!.fsrsWeights).toEqual([0.4, 1.2])
    expect((await db.mistake_points.get(mistake.id))!.contentMd).toBe('符号写反')
    const logs = await db.review_logs.toArray()
    expect(logs).toHaveLength(1)
    expect(logs[0]!.log.review).toBeInstanceOf(Date)
    expect((await db.study_records.get(study.id))!.minutes).toBe(45)
    // 全部导入行写入 outbox，登录后即可推送云端
    expect(await db.outbox.count()).toBe(7)
    expect((await db.subjects.get(subject.id))!.name).toBe('数学')
  })

  it('导入时 userId=local 的行认领给当前用户', async () => {
    const subject = await createSubject(db, '数学', 0)
    const file = await exportToPlainFile()
    await db.subjects.clear()
    await db.outbox.clear()

    setCurrentUserId('uid-9')
    const result = await importBackup(db, file)
    setCurrentUserId('local')

    expect(result.added).toBe(1)
    expect((await db.subjects.get(subject.id))!.userId).toBe('uid-9')
    const entry = (await db.outbox.toArray())[0]!
    expect((entry.payload as { userId: string }).userId).toBe('uid-9')
  })

  it('合并 LWW：本地较新不覆盖，导入较新才覆盖并记 outbox', async () => {
    const subject = await createSubject(db, '本地版', 0)
    await db.outbox.clear()

    const base: BackupFile = {
      version: 1,
      exportedAt: '2026-02-01T00:00:00.000Z',
      tables: {
        ...emptyTables(),
        subjects: [makeSubject({ id: subject.id, name: '备份旧版', updatedAt: '2020-01-01T00:00:00.000Z' })],
      },
    }
    const older = await importBackup(db, base)
    expect(older).toEqual({ added: 0, updated: 0 })
    expect((await db.subjects.get(subject.id))!.name).toBe('本地版')

    const newer: BackupFile = {
      ...base,
      tables: {
        ...emptyTables(),
        subjects: [makeSubject({ id: subject.id, name: '备份新版', updatedAt: '2099-01-01T00:00:00.000Z' })],
      },
    }
    const newerResult = await importBackup(db, newer)
    expect(newerResult).toEqual({ added: 0, updated: 1 })
    expect((await db.subjects.get(subject.id))!.name).toBe('备份新版')
    expect(await db.outbox.count()).toBe(1)
  })

  it('review_logs 只追加：重复导入同一备份不产生重复日志', async () => {
    const file: BackupFile = {
      version: 1,
      exportedAt: '2026-02-01T00:00:00.000Z',
      tables: { ...emptyTables(), review_logs: [makeLog('log-1')] },
    }

    const first = await importBackup(db, file)
    expect(first.added).toBe(1)
    const second = await importBackup(db, file)
    expect(second.added).toBe(0)
    expect(await db.review_logs.count()).toBe(1)
    expect(((await db.review_logs.get('log-1'))!).log.review).toBeInstanceOf(Date)
  })

  it('校验：顶层格式不对抛错；畸形行跳过不炸整体', async () => {
    await expect(importBackup(db, {})).rejects.toThrow()
    await expect(importBackup(db, { version: 2, tables: {} })).rejects.toThrow()
    await expect(importBackup(db, { version: 1, tables: { subjects: 'no' } })).rejects.toThrow()

    const file: BackupFile = {
      version: 1,
      exportedAt: '2026-02-01T00:00:00.000Z',
      tables: {
        ...emptyTables(),
        subjects: [
          makeSubject({ id: 's-ok', name: '好行' }),
          { name: '缺 id' } as unknown as Subject,
        ],
      },
    }
    const result = await importBackup(db, file)
    expect(result.added).toBe(1)
    expect(await db.subjects.count()).toBe(1)
    expect((await db.subjects.get('s-ok'))!.name).toBe('好行')
  })
})
