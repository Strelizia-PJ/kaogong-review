import { Fragment, useId, useState } from 'react'
import { compareWeights } from '../fsrs/weights'
import { FSRS_WEIGHT_HELP } from '../fsrs/weight-help'

interface Props {
  weights: number[] | null
  valueLabel?: string
}

function formatValue(value: number | null): string {
  return value === null ? '—' : value.toFixed(4)
}

export default function FsrsWeightComparison({ weights, valueLabel = '当前值' }: Props) {
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null)
  const helpId = useId()
  const rows = compareWeights(weights)
  const isChanged = (difference: number | null) => difference !== null && difference !== 0
  const changedCount = rows.filter((row) => isChanged(row.difference)).length
  const visibleRows = onlyChanged ? rows.filter((row) => isChanged(row.difference)) : rows
  const unavailableCount = rows.filter((row) => row.difference === null).length

  return (
    <div className="space-y-3 text-left text-sm text-neutral-700">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-3">
        <span aria-live="polite">已调整 <strong className="text-[color:var(--rh-accent)]">{changedCount}</strong> / {rows.length} 项</span>
        <button
          type="button"
          aria-pressed={onlyChanged}
          className={`tap-scale min-h-9 border px-2 text-xs ${onlyChanged ? 'border-[color:var(--rh-accent)] text-[color:var(--rh-accent)]' : 'border-neutral-300 text-neutral-600'}`}
          onClick={() => setOnlyChanged((value) => !value)}
        >
          只看变化
        </button>
      </div>
      {weights === null && <p className="text-xs text-neutral-500">尚未应用优化权重，当前使用出厂默认值。</p>}
      <div className="space-y-1 text-xs leading-relaxed text-neutral-500">
        <p>点击参数编号查看含义及调大、调小的影响。权重的大小没有统一的好坏标准。</p>
        <p>稳定性越高，记忆通常越持久；难度越高，通常越难巩固。下方解释假设其他参数与卡片状态不变，实际排期还受目标保持率、取整和算法上下限影响。</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-xs tabular-nums">
          <caption className="sr-only">FSRS 权重与出厂默认值的逐项对比</caption>
          <thead>
            <tr className="border-b border-neutral-200 text-neutral-500">
              <th scope="col" className="py-2 pr-2 text-left font-medium">参数</th>
              <th scope="col" className="px-1 py-2 text-right font-medium">默认值</th>
              <th scope="col" className="px-1 py-2 text-right font-medium">{valueLabel}</th>
              <th scope="col" className="py-2 pl-1 text-right font-medium">差值</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const help = FSRS_WEIGHT_HELP[row.index]
              const expanded = expandedIndex === row.index
              return (
                <Fragment key={row.index}>
                  <tr className={`border-b border-neutral-100 ${isChanged(row.difference) ? 'bg-neutral-50' : ''}`}>
                    <th scope="row" className="pr-2 text-left font-mono font-normal">
                      <button
                        type="button"
                        aria-label={`w[${row.index}] ${help?.name ?? '参数说明'}`}
                        aria-expanded={expanded}
                        aria-controls={expanded ? `${helpId}-${row.index}` : undefined}
                        className="min-h-10 text-[color:var(--rh-accent)] underline decoration-dotted underline-offset-4"
                        onClick={() => setExpandedIndex(expanded ? null : row.index)}
                      >
                        w[{row.index}] <span aria-hidden="true">?</span>
                      </button>
                    </th>
                    <td className="px-1 py-2 text-right text-neutral-500">{formatValue(row.defaultValue)}</td>
                    <td className={`px-1 py-2 text-right ${isChanged(row.difference) ? 'font-medium text-[color:var(--rh-accent)]' : ''}`}>{formatValue(row.currentValue)}</td>
                    <td className="py-2 pl-1 text-right">
                      {row.difference === null ? '—' : row.difference === 0 ? '未变' : `${row.difference > 0 ? '+' : ''}${formatValue(row.difference)}`}
                    </td>
                  </tr>
                  {expanded && (
                    <tr id={`${helpId}-${row.index}`}>
                      <td colSpan={4} className="whitespace-normal border-b border-neutral-200 bg-neutral-50 px-2 py-3 text-xs leading-relaxed">
                        {help ? (
                          <div className="space-y-2">
                            <strong className="text-sm text-neutral-800">{help.name}</strong>
                            {help.shortTerm && <p className="text-[color:var(--rh-accent)]">当前不参与调度：本应用已关闭同日短期复习，以下影响仅适用于开启短期模式时。</p>}
                            <p>{help.meaning}</p>
                            <p><span className="font-medium">调大：</span>{help.increase}</p>
                            <p><span className="font-medium">调小：</span>{help.decrease}</p>
                          </div>
                        ) : <p>此参数超出当前 FSRS-6 的说明范围。</p>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {visibleRows.length === 0 && (
              <tr><td colSpan={4} className="py-6 text-center text-neutral-500">按当前显示精度，没有变化项。</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs leading-relaxed text-neutral-500">
        与当前版本的出厂默认值对比。数值保留四位小数，差值 = {valueLabel} − 默认值；变化按显示精度判断。
      </p>
      {unavailableCount > 0 && <p className="text-xs text-neutral-500">有 {unavailableCount} 项缺少对应值，以「—」标示，不计入调整项数。</p>}
      <a className="inline-block text-xs text-[color:var(--rh-accent)] underline" href="https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm" target="_blank" rel="noreferrer">FSRS 官方算法说明</a>
    </div>
  )
}
