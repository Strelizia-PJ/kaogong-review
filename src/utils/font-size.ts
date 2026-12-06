/**
 * 界面字体大小四档设置：'small' / 'standard' / 'large' / 'xlarge'。
 * 机制：根字号 = 16px × scale（Tailwind rem 工具类全站缩放）；
 * antd-mobile 的 px 字号阶梯经 index.css 的 --font-scale calc 覆盖同步缩放。
 * 注意：逻辑与 main.tsx 启动调用保持一致，修改需同步。
 */

export type FontSize = 'small' | 'standard' | 'large' | 'xlarge'

export const FONT_SCALES: Record<FontSize, number> = {
  small: 0.85,
  standard: 1,
  large: 1.15,
  xlarge: 1.3,
}

const STORAGE_KEY = 'font-size'

const listeners = new Set<() => void>()

/** 读取用户设置的字体档位，未设置或非法值时默认标准 */
export function getFontSize(): FontSize {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored && stored in FONT_SCALES ? (stored as FontSize) : 'standard'
}

/** 保存字体档位并立即应用到文档 */
export function setFontSize(size: FontSize): void {
  localStorage.setItem(STORAGE_KEY, size)
  applyFontSize()
  for (const listener of listeners) listener()
}

/** 把档位应用到 <html>：根字号 + --font-scale 变量 */
export function applyFontSize(): void {
  const scale = FONT_SCALES[getFontSize()]
  document.documentElement.style.fontSize = `${16 * scale}px`
  document.documentElement.style.setProperty('--font-scale', String(scale))
}

/** 供 useSyncExternalStore 订阅：字体档位变化时通知 */
export function subscribeFontSize(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
