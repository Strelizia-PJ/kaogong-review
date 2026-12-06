import { useEffect, useRef, useState } from 'react'

/** ease-out-cubic：前快后慢，数字滚动有自然的收尾感 */
function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 数字滚动：rAF 驱动，ease-out；目标值变化时从当前显示值续动到新值。
 * 首次出现从 0 滚起；命中 prefers-reduced-motion 或 duration <= 0 时直接返回 target。
 * 返回的是中间帧浮点值，展示侧按需取整。
 */
export function useCountUp(target: number, duration = 550): number {
  const [display, setDisplay] = useState(() =>
    duration <= 0 || prefersReducedMotion() ? target : 0,
  )
  // 最新显示值的同步镜像：动画帧回调里读取，避免把 state 加进 effect 依赖
  const displayRef = useRef(display)

  useEffect(() => {
    const from = displayRef.current
    if (from === target) return

    if (duration <= 0 || prefersReducedMotion()) {
      displayRef.current = target
      setDisplay(target)
      return
    }

    let rafId = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1)
      const value = progress < 1 ? from + (target - from) * easeOut(progress) : target
      displayRef.current = value
      setDisplay(value)
      if (progress < 1) rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [target, duration])

  return display
}
