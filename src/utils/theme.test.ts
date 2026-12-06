import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyTheme,
  getThemeMode,
  initTheme,
  setThemeMode,
  subscribeTheme,
} from './theme'

/**
 * node 环境下搭建最小浏览器桩：localStorage / document / matchMedia。
 * theme.ts 全部在调用时才访问这些全局对象，桩在 import 后注入即可。
 */
function stubBrowser(initialPrefersDark: boolean) {
  const store = new Map<string, string>()
  const htmlClasses = new Set<string>()
  let themeColor = ''
  let prefersDark = initialPrefersDark
  const mediaListeners = new Set<() => void>()

  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
  })
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        toggle: (name: string, force: boolean) => {
          if (force) htmlClasses.add(name)
          else htmlClasses.delete(name)
        },
      },
    },
    querySelector: () => ({
      setAttribute: (_name: string, value: string) => {
        themeColor = value
      },
    }),
  })
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return prefersDark
    },
    addEventListener: (_type: string, listener: () => void) => {
      mediaListeners.add(listener)
    },
  }))

  return {
    hasDarkClass: () => htmlClasses.has('dark'),
    getThemeColor: () => themeColor,
    getStored: () => store.get('theme') ?? null,
    setPrefersDark(value: boolean) {
      prefersDark = value
    },
    emitSystemChange() {
      for (const listener of mediaListeners) listener()
    },
  }
}

describe('theme 三态主题管理', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('默认跟随系统：系统浅色时不加 dark class，theme-color 为浅色', () => {
    const browser = stubBrowser(false)
    expect(getThemeMode()).toBe('system')
    expect(applyTheme('system')).toBe('light')
    expect(browser.hasDarkClass()).toBe(false)
    expect(browser.getThemeColor()).toBe('#e8e5e1')
  })

  it('跟随系统：系统深色时加 dark class，theme-color 为深色', () => {
    const browser = stubBrowser(true)
    expect(applyTheme('system')).toBe('dark')
    expect(browser.hasDarkClass()).toBe(true)
    expect(browser.getThemeColor()).toBe('#11181b')
  })

  it('setThemeMode 持久化并应用：深色', () => {
    const browser = stubBrowser(false)
    setThemeMode('dark')
    expect(browser.getStored()).toBe('dark')
    expect(getThemeMode()).toBe('dark')
    expect(browser.hasDarkClass()).toBe(true)
    expect(browser.getThemeColor()).toBe('#11181b')
  })

  it('setThemeMode 持久化并应用：浅色覆盖系统深色', () => {
    const browser = stubBrowser(true)
    setThemeMode('light')
    expect(browser.getStored()).toBe('light')
    expect(browser.hasDarkClass()).toBe(false)
    expect(browser.getThemeColor()).toBe('#e8e5e1')
  })

  it('system 态监听系统切换并重新应用', () => {
    const browser = stubBrowser(false)
    initTheme()
    expect(browser.hasDarkClass()).toBe(false)

    browser.setPrefersDark(true)
    browser.emitSystemChange()
    expect(browser.hasDarkClass()).toBe(true)
    expect(browser.getThemeColor()).toBe('#11181b')
  })

  it('非 system 态下系统切换不影响主题', () => {
    const browser = stubBrowser(false)
    initTheme()
    setThemeMode('light')

    browser.setPrefersDark(true)
    browser.emitSystemChange()
    expect(browser.hasDarkClass()).toBe(false)
    expect(getThemeMode()).toBe('light')
  })

  it('setThemeMode 通知订阅者（getSnapshot 模式）', () => {
    stubBrowser(false)
    const listener = vi.fn()
    const unsubscribe = subscribeTheme(listener)

    setThemeMode('dark')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(getThemeMode()).toBe('dark')

    unsubscribe()
    setThemeMode('light')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
