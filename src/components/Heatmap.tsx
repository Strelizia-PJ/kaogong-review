import { useMemo } from 'react'
import { startOfTodayLocal, toLocalDateKey } from '../utils/datetime'

export interface HeatmapProps {
  /** 本地日 'YYYY-MM-DD' → 该日复习次数 */
  data: Record<string, number>
  /** 列数（周数），最后一列为今天所在周 */
  weeks: number
  onDayClick?: (dateKey: string, count: number) => void
  /** 选中的日期键（选中态加 ring 高亮，StatsPage 用） */
  selectedKey?: string
  className?: string
  /**
   * 自适应填满模式：格子由固定 13px 改为 aspect-square 随容器宽度拉伸，
   * 并按周数限制最大宽度（约 29px/格）防止宽窗口下格子过大。
   * 今日页卡片用（消除垂直留白）；统计页年图不用（保持固定格子横向滚动）。
   */
  fill?: boolean
  /**
   * 色阶阈值（升序）：值 >0 且 ≤thresholds[0] 为 1 档，依次类推，
   * 超过末位阈值为最高档。缺省 [2, 4, 6]（复习次数口径 4 档）。
   */
  thresholds?: number[]
  /** 色阶颜色（含首位的空档占位，长度 = 阈值数 + 2），缺省次数口径色阶 */
  ladder?: string[]
  /** 格子 tooltip 的值文案，缺省 `${value} 次`（时长口径传 formatMinutes） */
  formatValue?: (value: number) => string
}

/** 色阶：0 次走中性底类（深色模式随变量自动反转），1+ 档用主题色透明度阶梯（缺省为次数口径 4 档） */
const LEVEL_COLORS: string[] = [
  '',
  'color-mix(in srgb, var(--adm-color-primary) 35%, transparent)',
  'color-mix(in srgb, var(--adm-color-primary) 55%, transparent)',
  'color-mix(in srgb, var(--adm-color-primary) 75%, transparent)',
  'var(--adm-color-primary)',
]

/** 复习时长口径的色阶阈值：每小时一档——≤1h…≤6h 各一档，>6h 为最深档 */
export const MINUTE_THRESHOLDS = [60, 120, 180, 240, 300, 360]

/** 复习时长口径：每小时一档（≤1h…≤6h、>6h 共 7 档），与 MINUTE_THRESHOLDS 一一对应；
 * 首位空串为 0 值占位（走中性底），色阶共 8 位 = 阈值数 6 + 2 */
export const MINUTE_LADDER = [
  '',
  ...[16, 29, 42, 55, 68, 82, 100].map(
    (p) => `color-mix(in srgb, var(--adm-color-primary) ${p}%, transparent)`,
  ),
]

function levelOf(count: number, thresholds: number[]): number {
  if (count <= 0) return 0
  for (let i = 0; i < thresholds.length; i++) {
    if (count <= thresholds[i]) return i + 1
  }
  return thresholds.length + 1
}

/** 本地周一 00:00（一周从周一起） */
function startOfWeekMonday(d: Date): Date {
  const r = new Date(d)
  r.setHours(0, 0, 0, 0)
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7))
  return r
}

/** 'YYYY-MM-DD' → 'M月D日' */
function monthDayLabel(key: string): string {
  const [, m, d] = key.split('-')
  return `${Number(m)}月${Number(d)}日`
}

/**
 * 复习热力图格子阵：7 行（周一到周日）× weeks 列，列从左到右时间正序，
 * 最后一列为今天所在周；未来日期格不渲染（位于流式布局末尾，不影响前面的格子定位）。
 * 只负责格子阵与图例，周期总次数等汇总由调用方显示。
 */
export default function Heatmap(props: HeatmapProps) {
  const {
    data,
    weeks,
    onDayClick,
    selectedKey,
    className,
    fill = false,
    thresholds = [2, 4, 6],
    ladder = LEVEL_COLORS,
    formatValue = (value: number) => `${value} 次`,
  } = props

  const cells = useMemo(() => {
    const today = startOfTodayLocal()
    // 首列周一 = 今天所在周的周一往前推 (weeks - 1) 周，保证最后一列含今天
    const firstMonday = startOfWeekMonday(today)
    firstMonday.setDate(firstMonday.getDate() - (weeks - 1) * 7)
    const list: { key: string; count: number; level: number; future: boolean }[] = []
    const cursor = new Date(firstMonday)
    for (let c = 0; c < weeks; c++) {
      for (let r = 0; r < 7; r++) {
        const key = toLocalDateKey(cursor)
        const count = data[key] ?? 0
        list.push({ key, count, level: levelOf(count, thresholds), future: cursor > today })
        cursor.setDate(cursor.getDate() + 1)
      }
    }
    return list
  }, [data, weeks, thresholds, ladder])

  return (
    <div
      className={`grid grid-flow-col gap-[3px] ${
        fill
          ? 'auto-cols-fr mx-auto w-full grid-rows-[repeat(7,auto)]'
          : 'auto-cols-[13px] grid-rows-[repeat(7,13px)]'
      } ${className ?? ''}`}
      style={fill ? { maxWidth: weeks * 29 } : undefined}
    >
      {cells.map((cell) =>
        cell.future ? null : (
          <div
            key={cell.key}
            className={`${fill ? 'aspect-square w-full' : 'h-[13px] w-[13px]'} ${
              cell.level === 0 ? 'bg-neutral-100' : ''
            } ${onDayClick ? 'cursor-pointer' : ''}`}
            style={{
              ...(cell.level === 0 ? null : { backgroundColor: ladder[cell.level] }),
              // 选中态 ring 用 inline boxShadow，避免 Tailwind 对 var 颜色的歧义解析
              ...(selectedKey === cell.key
                ? { boxShadow: '0 0 0 2px var(--adm-color-primary)' }
                : null),
            }}
            title={`${monthDayLabel(cell.key)} · ${formatValue(cell.count)}`}
            onClick={onDayClick ? () => onDayClick(cell.key, cell.count) : undefined}
          />
        ),
      )}
    </div>
  )
}

/** 图例：「少 □□□□□ 多」迷你色阶（供今日页/统计页复用），可传自定义色阶 */
export function HeatmapLegend({ ladder = LEVEL_COLORS }: { ladder?: string[] }) {
  return (
    <div className="flex items-center gap-1 text-xs text-neutral-400">
      <span>少</span>
      {ladder.map((color, i) => (
        <span
          key={i}
          className={`h-[10px] w-[10px] ${i === 0 ? 'bg-neutral-100' : ''}`}
          style={i === 0 ? undefined : { backgroundColor: color }}
        />
      ))}
      <span>多</span>
    </div>
  )
}
