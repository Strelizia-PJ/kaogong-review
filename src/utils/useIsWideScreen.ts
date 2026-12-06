import { useEffect, useState } from 'react'

const QUERY = '(min-width: 1024px)'

/** 是否处于桌面双栏形态（≥1024px，与 AppShell 侧边导航的 lg 断点一致）；监听宽度变化，卸载时清理 */
export function useIsWideScreen(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(QUERY).matches)

  useEffect(() => {
    const mql = window.matchMedia(QUERY)
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  return wide
}
