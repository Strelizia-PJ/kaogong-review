/**
 * 三态主题管理：'system'（跟随系统）/ 'light' / 'dark'。
 * 通过在 <html> 上加/移 .dark class 驱动全局暗色样式（变量反转见 index.css），
 * 并同步 <meta name="theme-color">。
 * 注意：index.html 头部的内联 FOUC 防护脚本与本文件逻辑保持一致，修改需同步。
 */

export type ThemeMode = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'theme'

/* RhineLabUI 纸面色：亮=暖灰白纸 #e8e5e1，暗=石墨纸 #11181b（参考站 DESIGN.md 明暗配色） */
const LIGHT_THEME_COLOR = '#e8e5e1'
const DARK_THEME_COLOR = '#11181b'

const listeners = new Set<() => void>()

/** 读取用户设置的主题模式，未设置或非法值时默认跟随系统 */
export function getThemeMode(): ThemeMode {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/** 保存主题模式并立即应用到文档 */
export function setThemeMode(mode: ThemeMode): void {
  localStorage.setItem(STORAGE_KEY, mode)
  applyTheme(mode)
  for (const listener of listeners) listener()
}

/** mode === 'system' 时按 prefers-color-scheme 解析出实际生效的主题 */
export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return mode
}

/** 把主题应用到 <html> class 与 theme-color meta，返回生效主题 */
export function applyTheme(mode: ThemeMode): 'light' | 'dark' {
  const effective = resolveTheme(mode)
  document.documentElement.classList.toggle('dark', effective === 'dark')
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', effective === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR)
  return effective
}

/** 供 useSyncExternalStore 订阅：主题模式变化时通知 */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 启动时调用一次：应用已保存的主题，并在跟随系统时监听系统深色模式切换 */
export function initTheme(): void {
  applyTheme(getThemeMode())
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getThemeMode() === 'system') {
      applyTheme('system')
      for (const listener of listeners) listener()
    }
  })
}
