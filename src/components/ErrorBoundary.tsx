import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: unknown
}

/**
 * 全局渲染错误兜底：捕获子树渲染错误，展示可恢复的全屏提示，避免白屏。
 * 故意不用 antd-mobile 组件——若错误源自组件库本身，fallback 仍需能正常渲染。
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] 渲染错误：', error, errorInfo.componentStack)
  }

  render() {
    const { error } = this.state
    if (error === null) return this.props.children

    return (
      <div className="flex min-h-dvh flex-col items-center justify-center p-6 text-center">
        <h1 className="text-lg font-semibold text-neutral-900">页面出错了</h1>
        <p className="mt-2 max-w-80 break-all text-xs text-neutral-500">
          {String(error).slice(0, 200)}
        </p>
        <div className="mt-6 flex gap-3">
          <button
            type="button"
            className="border border-neutral-300 bg-white px-4 py-2 text-sm text-neutral-900"
            onClick={() => window.location.reload()}
          >
            重新加载
          </button>
          <button
            type="button"
            className="bg-neutral-900 px-4 py-2 text-sm text-neutral-50"
            onClick={() => {
              window.location.href = '/'
            }}
          >
            返回今日
          </button>
        </div>
      </div>
    )
  }
}
