import { useMemo } from 'react'
import { cn } from '../utils/format'
import { parseCloze } from '../utils/cloze'

interface ClozeViewProps {
  /** 含 ==标记== 的原始 contentMd */
  content: string
  className?: string
  /** 已揭示空位序号（第几个空，0 起）：填入墨色原文词，未自测空按出现顺序错峰播填词动画 */
  revealed?: Set<number>
  /** 已自测空位序号：填入暖棕强调词；整体核对其余空时不重播本空动画 */
  selfTested?: Set<number>
  /** 空位点击回调（答题面单空自测）；不传 = 空位纯展示不可点（详情页用法） */
  onBlankClick?: (blankIndex: number) => void
}

/**
 * 挖空展示（答题面/核对面/详情页自测态）：text 段照排，blank 段显示为下划线空位，
 * 空位宽度按原文字数近似（em 单位与中文字等宽，填词前后宽度一致零回流），
 * 保留换行（whitespace-pre-wrap）。
 * 传入 onBlankClick 后空位可点击自测（原地填词，anim-blank-fill 入场）；
 * revealed/selfTested 控制整体核对与已自测空的着色。全不传 = 纯展示。
 * 全文展示由调用方用 MarkdownView + stripCloze 完成，不在此组件内。
 */
export default function ClozeView({
  content,
  className,
  revealed,
  selfTested,
  onBlankClick,
}: ClozeViewProps) {
  const segments = useMemo(() => parseCloze(content), [content])

  // 整体核对错峰表：空位序号 → 填词动画延迟，未自测的空按出现顺序每空 70ms（首个 0ms）
  const delays = useMemo(() => {
    const map = new Map<number, number>()
    if (!revealed) return map
    let blank = 0
    let order = 0
    for (const seg of segments) {
      if (seg.kind === 'blank') {
        if (revealed.has(blank) && !selfTested?.has(blank)) map.set(blank, order++ * 70)
        blank++
      }
    }
    return map
  }, [segments, revealed, selfTested])

  let blank = 0
  const nodes = segments.map((seg, i) => {
    if (seg.kind === 'text') return <span key={i}>{seg.text}</span>
    const ordinal = blank++
    const self = selfTested?.has(ordinal) ?? false
    const shown = self || (revealed?.has(ordinal) ?? false)
    // 已自测空在整体核对时保持强调色、不重播动画（revealed 命中本空即静默）
    const animate = shown && !(self && revealed?.has(ordinal))
    const delay = animate && !self ? delays.get(ordinal) : undefined
    return (
      <span
        key={i}
        className={cn(
          'mx-0.5 inline-block border-b align-baseline transition-colors motion-reduce:transition-none',
          shown ? 'border-transparent' : 'border-neutral-400',
          self && 'text-[color:var(--rh-accent)]',
          !shown &&
            onBlankClick &&
            // 高度让空档热区扩展到 16px：空 inline-block 的底边（即下划线）始终钉在
            // 基线上，向上生长不超出 leading-8 行盒，行高布局零变化
            'h-4 cursor-pointer hover:border-[color:var(--rh-accent)] active:bg-[color:var(--rh-line)]',
        )}
        style={{ width: `${Math.max(2, seg.text.length)}em` }}
        aria-label={shown ? undefined : '挖空'}
        onClick={!shown && onBlankClick ? () => onBlankClick(ordinal) : undefined}
      >
        {shown && (
          <span
            className={animate ? 'anim-blank-fill' : undefined}
            style={delay ? { animationDelay: `${delay}ms` } : undefined}
          >
            {seg.text}
          </span>
        )}
      </span>
    )
  })

  return (
    <div
      className={cn(
        'whitespace-pre-wrap break-words text-[15px] leading-8 text-neutral-900',
        className,
      )}
    >
      {nodes}
    </div>
  )
}
