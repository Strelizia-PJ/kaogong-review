import type { StudyRecord } from './types'

/** 同日历史记录按修改时刻取最新值，不把每日总时长当作多段时长累加。 */
export function latestStudyRecord(rows: StudyRecord[]): StudyRecord | undefined {
  return rows.reduce<StudyRecord | undefined>((latest, row) => {
    if (!latest) return row
    const difference = Date.parse(row.updatedAt) - Date.parse(latest.updatedAt)
    return difference > 0 || (difference === 0 && row.id > latest.id) ? row : latest
  }, undefined)
}
