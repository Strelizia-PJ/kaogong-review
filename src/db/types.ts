import type { Card, ReviewLog } from 'ts-fsrs'

/** 科目 */
export interface Subject {
  id: string
  userId: string
  name: string
  sortOrder: number
  /** 目标保持率 (0-1]，按科目参数化 FSRS */
  desiredRetention: number
  /** 科目级搁置：其下知识点全部移出到期队列与统计 */
  suspended: boolean
  /** 软删除标记，同步阶段映射到 Postgres 后保持同构 */
  deleted: boolean
  /** ISO8601 UTC 字符串 */
  createdAt: string
  updatedAt: string
}

/** 科目下的二级子类 */
export interface Category {
  id: string
  userId: string
  subjectId: string
  name: string
  sortOrder: number
  deleted: boolean
  createdAt: string
  updatedAt: string
}

/** 用户级全局设置（一行/用户） */
export interface UserSettings {
  id: string
  userId: string
  /** FSRS 权重，null 表示用 ts-fsrs 库默认值 */
  fsrsWeights: number[] | null
  /** 最近一次权重修改时间（ISO8601 UTC），null 表示从未修改 */
  weightsUpdatedAt: string | null
  /** 考试日期（本地日历日 'YYYY-MM-DD'），null 表示未设置；今日页据此显示倒计时 */
  examDate: string | null
  createdAt: string
  updatedAt: string
}

/** 知识点（一张 FSRS 卡片） */
export interface KnowledgePoint {
  id: string
  userId: string
  subjectId: string
  /** 所属二级子类，null 表示未分类 */
  categoryId: string | null
  name: string
  contentMd: string
  tags: string[]
  /** 知识点级搁置：移出到期队列与统计 */
  suspended: boolean
  /** ts-fsrs 卡片原样存储（内含 Date 对象，IndexedDB 结构化克隆可保留） */
  card: Card
  /** card.due 的 ISO 镜像，便于索引查询 */
  due: string
  deleted: boolean
  createdAt: string
  updatedAt: string
}

/** 易错点 */
export interface MistakePoint {
  id: string
  userId: string
  /** 关联知识点，可为空 */
  kpId: string | null
  contentMd: string
  tags: string[]
  errorCount: number
  deleted: boolean
  createdAt: string
  updatedAt: string
}

/** 复习日志（ts-fsrs 原始日志原样保存） */
export interface ReviewLogRecord {
  id: string
  userId: string
  kpId: string
  /** 1-4，即 Rating.Again..Rating.Easy */
  rating: number
  log: ReviewLog
  /** ISO8601 UTC 字符串 */
  reviewedAt: string
  /** 云端首次接收时间；本地未推送日志无此字段，不能用复习时间充当同步游标 */
  receivedAt?: string
}

/** 每日学习时长（同一天重录 = 同 id 更新，(userId, dayKey) 唯一一行） */
export interface StudyRecord {
  id: string
  userId: string
  /** 本地日历日 'YYYY-MM-DD' */
  dayKey: string
  /** 当日学习分钟数，1-1440 */
  minutes: number
  /** 无删除入口，仅为与六表模式统一保留 */
  deleted: boolean
  createdAt: string
  updatedAt: string
}

/** 同步待发队列条目：删除也是带 deleted=true 的行更新，因此只有 upsert 一种 op */
export interface OutboxEntry {
  /** 自增主键，由 Dexie 生成 */
  seq?: number
  table:
    | 'subjects'
    | 'knowledge_points'
    | 'mistake_points'
    | 'review_logs'
    | 'categories'
    | 'user_settings'
    | 'study_records'
  op: 'upsert'
  rowId: string
  /** 整行快照 */
  payload: unknown
}

/** 同步游标等元数据（如 lastPulledAt），本阶段只建表 */
export interface MetaEntry {
  key: string
  value: unknown
}
