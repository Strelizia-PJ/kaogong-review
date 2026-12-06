/** 各保持率档位的间隔模拟数据（「良好」评级推进） */
const INTERVAL_ROWS = [
  { retention: '0.85', intervals: '4→31→173→773', reviews: '≈2 次', revisit: '8' },
  { retention: '0.87', intervals: '3→21→106→434', reviews: '≈2 次', revisit: '5' },
  { retention: '0.90（默认）', intervals: '3→14→57→196', reviews: '≈3 次', revisit: '3' },
  { retention: '0.93', intervals: '3→8→26→72', reviews: '≈3 次', revisit: '2' },
  { retention: '0.95', intervals: '3→6→15→34', reviews: '≈4 次', revisit: '1' },
  { retention: '0.98', intervals: '3→3→4→6', reviews: '≈6 次', revisit: '1' },
]

/** 「目标保持率」帮助弹窗正文：说明 + 间隔模拟表 + 冲刺建议（中性变量类，深浅色自动适配） */
export default function RetentionHelp() {
  return (
    <div className="space-y-3 text-left text-sm text-neutral-700">
      <p>
        目标保持率 = 每次把卡排到你面前时，预计你的记忆还剩多少比例；调高 → 间隔更短、复习更频繁、记得更牢；调低 → 间隔更长、更省时间。滑杆范围 0.80–0.98，按科目独立生效。
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr className="border-b border-neutral-200 text-neutral-500">
              <th className="px-1.5 py-1.5 text-left font-medium">保持率</th>
              <th className="px-1.5 py-1.5 text-left font-medium">连续记得时的间隔推进（天）</th>
              <th className="px-1.5 py-1.5 text-left font-medium">100 天内约复习</th>
              <th className="px-1.5 py-1.5 text-left font-medium">忘了后几天再见</th>
            </tr>
          </thead>
          <tbody>
            {INTERVAL_ROWS.map((row) => (
              <tr key={row.retention} className="border-b border-neutral-100">
                <td className="px-1.5 py-1.5">{row.retention}</td>
                <td className="whitespace-nowrap px-1.5 py-1.5">{row.intervals}</td>
                <td className="px-1.5 py-1.5">{row.reviews}</td>
                <td className="px-1.5 py-1.5">{row.revisit}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-1.5 text-xs text-neutral-400">
          「间隔推进」= 每次评「良好」后距下次复习的天数。
        </p>
        <p className="mt-1 text-xs text-neutral-400">
          间隔为当前算法版本的模拟值，实际随你的记忆状态浮动。
        </p>
      </div>

      <p>
        冲刺建议：距考试不到 100 天时，建议重点科目设 0.93——100 天内每张卡约出现 3 次、第 3 次落在第 37 天附近，考前节奏刚好；0.95 复习量近一倍而收益边际递减；0.98 每张卡 100 天内约出现 6 次，负担极重，仅建议考前最后几周对极少数重点卡临时使用。
      </p>
    </div>
  )
}
