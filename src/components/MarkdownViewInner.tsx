import ReactMarkdown from 'react-markdown'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { cn } from '../utils/format'
// KaTeX 样式随本组件进入懒加载 chunk，字体惰性下载（首屏不加载）
import 'katex/dist/katex.min.css'

interface MarkdownViewProps {
  content: string
  className?: string
}

/**
 * Markdown 渲染实现（由 MarkdownView 懒加载）：
 * 行内公式 $...$，块级公式 $$...$$（remark-math 默认行为）。
 * KaTeX 长公式由 index.css 中 .katex-display { overflow-x: auto } 横向滚动。
 * 暗色下由 dark:prose-invert 反转排版配色。
 */
export default function MarkdownViewInner({ content, className }: MarkdownViewProps) {
  return (
    <div
      className={cn(
        'prose prose-sm max-w-none break-words text-neutral-900 dark:prose-invert',
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
