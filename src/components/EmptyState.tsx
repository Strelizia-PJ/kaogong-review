import type { ReactNode } from 'react'
import { UnorderedListOutline } from 'antd-mobile-icons'

interface EmptyStateProps {
  /** 图标位内容，默认给一个通用的空列表图标 */
  icon?: ReactNode
  title: string
  hint?: string
  /** 标题下方的可选操作区（按钮等） */
  action?: ReactNode
}

/** 统一空态构图：56px 方形线框图标位 + 标题 + 提示 + 可选操作，整体淡入 */
export default function EmptyState({ icon, title, hint, action }: EmptyStateProps) {
  return (
    <div className="anim-fade flex flex-col items-center px-8 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center border border-neutral-200 text-2xl text-neutral-400">
        {icon ?? <UnorderedListOutline />}
      </div>
      <p className="mt-4 text-base text-neutral-900">{title}</p>
      {hint && <p className="mt-1 text-sm text-neutral-400">{hint}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}
