import { useEffect, useState } from 'react'
import { registerSW } from 'virtual:pwa-register'

/**
 * PWA 新版本提示（registerType: 'prompt'）：有新 Service Worker 等待激活时，
 * 在 TabBar 上方悬浮提示，用户点「刷新」激活并重载，点「关闭」本次忽略。
 * 样式复刻 RhineLabUI .pwa-update-notice：墨绿黑方条 + 白字 + 竖线分隔的操作钮。
 */
export default function UpdatePrompt() {
  const [needRefresh, setNeedRefresh] = useState(false)
  const [updateSW, setUpdateSW] = useState<ReturnType<typeof registerSW> | null>(null)

  useEffect(() => {
    // setState 传函数会被当作 updater，因此包一层箭头函数
    setUpdateSW(() =>
      registerSW({
        onNeedRefresh() {
          setNeedRefresh(true)
        },
        onOfflineReady() {
          // 首次离线可用无需打扰用户
        },
      }),
    )
  }, [])

  if (!needRefresh) return null

  return (
    <div className="app-float-bar flex min-h-[44px] items-center justify-between gap-5 bg-[#30362a] text-[#f1efdf]">
      <span className="pl-4 text-xs leading-[44px] tracking-[0.5px]">新版本可用</span>
      <div className="flex shrink-0 self-stretch">
        <button
          type="button"
          className="flex items-center border-l border-[#737767] bg-transparent px-4 text-xs leading-none"
          onClick={() => setNeedRefresh(false)}
        >
          关闭
        </button>
        <button
          type="button"
          className="flex items-center border-l border-[#737767] bg-transparent px-4 text-xs leading-none"
          onClick={() => {
            void updateSW?.(true)
          }}
        >
          刷新
        </button>
      </div>
    </div>
  )
}
