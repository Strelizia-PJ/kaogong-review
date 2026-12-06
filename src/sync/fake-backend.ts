import { fromSnakeCase, toSnakeCase } from '../supabase/client'
import type { SyncBackend, SyncTable } from './backend'

/** 假服务器收到的一次 pull 查询记录（供查询次数/行数断言） */
export interface FakeQuery {
  table: SyncTable
  rowCount: number
}

function timeColumn(table: SyncTable): 'updated_at' | 'received_at' {
  return table === 'review_logs' ? 'received_at' : 'updated_at'
}

/** JSON 序列化往返：模拟真实链路中 Date → ISO 字符串的退化 */
function jsonRoundtrip<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 内存版假服务器：Map<table, Map<id, snakeRow>>。
 * 复刻服务端语义：
 *   - upsert 时 updated_at 被"触发器"用可控服务器时钟覆写（每次 push 调用时钟自进 1ms，
 *     保证多端先后推送的时间可比较；也可用 tick() 手动步进）；
 *   - 行经 JSON 往返（card/log 内 Date 退化为 ISO 字符串）；
 *   - 日志首次 push 分配 received_at，重推保留原内容；
 *   - pull 按 updated_at/received_at 严格大于 since 过滤、(时间列, id) 双键升序、offset/limit 切片。
 * 存储为 snake_case，返回行经 fromSnakeCase —— 与 createSupabaseBackend 行为一致。
 */
export class FakeBackend implements SyncBackend {
  readonly store = new Map<SyncTable, Map<string, Record<string, unknown>>>()
  /** 服务器时钟（毫秒），可手动读写或用 tick() 步进 */
  nowMs: number
  queries: FakeQuery[] = []

  constructor(nowMs = Date.now()) {
    this.nowMs = nowMs
  }

  tick(ms = 1000): void {
    this.nowMs += ms
  }

  private clockIso(): string {
    return new Date(this.nowMs).toISOString()
  }

  private tableOf(table: SyncTable): Map<string, Record<string, unknown>> {
    let map = this.store.get(table)
    if (!map) {
      map = new Map()
      this.store.set(table, map)
    }
    return map
  }

  /** 断言用：读服务器上的原样 snake 行 */
  get(table: SyncTable, id: string): Record<string, unknown> | undefined {
    return this.tableOf(table).get(id)
  }

  count(table: SyncTable): number {
    return this.tableOf(table).size
  }

  /** 测试预置远端行：时间列缺省时用当前服务器时钟补上；显式给出的时间原样保留 */
  seed(table: SyncTable, row: Record<string, unknown>): void {
    const column = timeColumn(table)
    const stamped: Record<string, unknown> = { ...row }
    if (stamped[column] === undefined) stamped[column] = this.clockIso()
    this.tableOf(table).set(String(row.id), stamped)
  }

  async pull(table: SyncTable, sinceIso: string, offset: number, limit: number): Promise<Record<string, unknown>[]> {
    const column = timeColumn(table)
    const sinceMs = Date.parse(sinceIso)
    const rows = [...this.tableOf(table).values()]
      .filter((row) => Date.parse(String(row[column])) > sinceMs)
      .sort((a, b) => {
        // 与 Supabase 实现一致：(增量时间列, id) 复合升序
        const timeDiff = Date.parse(String(a[column])) - Date.parse(String(b[column]))
        if (timeDiff !== 0) return timeDiff
        const aId = String(a.id)
        const bId = String(b.id)
        return aId < bId ? -1 : aId > bId ? 1 : 0
      })
      .slice(offset, offset + limit)
      .map((row) => fromSnakeCase(jsonRoundtrip(row)))
    this.queries.push({ table, rowCount: rows.length })
    return rows
  }

  async push(table: SyncTable, rows: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
    this.tick(1) // 模拟时间流逝：不同 push 调用的服务器时间单调递增
    const map = this.tableOf(table)
    const out: Record<string, unknown>[] = []
    for (const row of rows) {
      const snake = jsonRoundtrip(toSnakeCase(row))
      if (table !== 'review_logs') snake.updated_at = this.clockIso() // 触发器覆写
      else {
        const existing = map.get(String(snake.id))
        if (existing) {
          out.push(fromSnakeCase({ ...existing }))
          continue
        }
        snake.received_at = this.clockIso()
      }
      map.set(String(snake.id), snake)
      out.push(fromSnakeCase({ ...snake }))
    }
    return out
  }
}
