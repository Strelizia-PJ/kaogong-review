import { useMemo, useRef, type TouchEvent as ReactTouchEvent } from 'react'
import { Toast } from 'antd-mobile'
import { blankSelection, countBlanks, parseCloze, removeBlankAt } from '../utils/cloze'

interface ClozeEditorProps {
  /** 含 ==标记== 的原始 contentMd（受控） */
  value: string
  onChange: (next: string) => void
}

/**
 * 挖空勾选编辑器的勾选态：全文平铺（DOM 文本 = stripped 文本，偏移 1:1 映射），
 * 拖选任意连续文字松手即挖空；点已有空（暖棕下划线段）取消挖空。
 * 鼠标与触摸共用原生文本选区（mouseup/touchend 读取）。
 */
export default function ClozeEditor({ value, onChange }: ClozeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const segments = useMemo(() => parseCloze(value), [value])
  const blanks = countBlanks(value)

  /** 计算选区在 stripped 坐标系下的 [start, end)；选区不在容器内返回 null */
  const readSelection = (): [number, number] | null => {
    const container = containerRef.current
    const sel = window.getSelection()
    if (!container || !sel || sel.rangeCount === 0) return null
    const range = sel.getRangeAt(0)
    if (!container.contains(range.commonAncestorContainer)) return null
    const measure = document.createRange()
    measure.selectNodeContents(container)
    // start 偏移：把选区起点前的内容截进 measure，取文本长度
    measure.setEnd(range.startContainer, range.startOffset)
    const start = measure.toString().length
    measure.selectNodeContents(container)
    measure.setEnd(range.endContainer, range.endOffset)
    const end = measure.toString().length
    return [start, end]
  }

  const handleSelectEnd = () => {
    const sel = readSelection()
    if (!sel) return
    const [start, end] = sel
    if (start === end) {
      // 空选区：落在已有空上则取消该空（点击交互）
      const target = window.getSelection()?.anchorNode?.parentElement?.closest('[data-blank]')
      if (target) {
        const index = Number(target.getAttribute('data-blank'))
        if (Number.isInteger(index)) onChange(removeBlankAt(value, index))
      }
      return
    }
    const next = blankSelection(value, start, end)
    if (next === null) {
      Toast.show('该选区无法挖空：不能跨已有空或包含 Markdown/公式符号')
      return
    }
    onChange(next)
    window.getSelection()?.removeAllRanges()
  }

  // 触摸端 touchend 时原生选区可能尚未定格，且 preventDefault 抑制后续 click；
  // 延迟一帧读取选区完成挖空/取消
  const onTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    e.preventDefault()
    setTimeout(handleSelectEnd, 0)
  }

  return (
    <div>
      <div
        ref={containerRef}
        className="min-h-[160px] cursor-text select-text whitespace-pre-wrap border border-neutral-100 bg-white p-4 text-[15px] leading-8 text-neutral-900"
        onMouseUp={handleSelectEnd}
        onTouchEnd={onTouchEnd}
      >
        {segments.map((seg, i) =>
          seg.kind === 'text' ? (
            <span key={i}>{seg.text}</span>
          ) : (
            <span
              key={i}
              data-blank={segments.slice(0, i).filter((s) => s.kind === 'blank').length}
              className="border-b-2 border-[color:var(--rh-accent)] bg-[color-mix(in_srgb,var(--rh-accent)_10%,transparent)]"
            >
              {seg.text}
            </span>
          ),
        )}
      </div>
      <p className="mt-2 text-xs text-neutral-400">
        拖选文字挖空（点已有空取消）· 已挖 {blanks} 处
      </p>
    </div>
  )
}
