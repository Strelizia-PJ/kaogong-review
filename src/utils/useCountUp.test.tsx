import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { useCountUp } from './useCountUp'

/**
 * vitest node 环境没有 DOM，react-dom/client 无法挂载，effect 与 rAF 路径跑不了；
 * 这里用 renderToString 覆盖三条同步可判定的路径（首次渲染值），
 * 帧动画推进路径留给浏览器人工验证。
 */
function renderFirstPaint(target: number, duration?: number): string {
  function Probe() {
    const value =
      duration === undefined ? useCountUp(target) : useCountUp(target, duration)
    return <>{value}</>
  }
  return renderToString(<Probe />)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useCountUp', () => {
  it('命中 prefers-reduced-motion 时首次渲染即返回目标值', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }))
    expect(renderFirstPaint(42)).toBe('42')
  })

  it('duration <= 0 时首次渲染即返回目标值', () => {
    expect(renderFirstPaint(42, 0)).toBe('42')
  })

  it('正常动效路径首次渲染返回 0，等待 rAF 从 0 滚向目标值', () => {
    // node 环境无 matchMedia，prefersReducedMotion() 恒为 false
    expect(renderFirstPaint(42)).toBe('0')
  })
})
