import { lazy, Suspense } from 'react'
import { cn } from '../utils/format'

const Inner = lazy(() => import('./MarkdownViewInner'))

interface MarkdownViewProps {
  content: string
  className?: string
}

/** 懒加载壳：react-markdown/KaTeX 体积大，首屏不加载，渲染前用简版占位 */
export default function MarkdownView({ content, className }: MarkdownViewProps) {
  return (
    <Suspense
      fallback={
        <div className={cn('prose prose-sm max-w-none', className)} aria-hidden>
          <div className="h-3.5 w-full animate-pulse bg-neutral-100" />
          <div className="mt-2 h-3.5 w-5/6 animate-pulse bg-neutral-100" />
          <div className="mt-2 h-3.5 w-2/3 animate-pulse bg-neutral-100" />
        </div>
      }
    >
      <Inner content={content} className={className} />
    </Suspense>
  )
}
