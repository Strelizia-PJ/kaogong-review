import type { NavigateFunction } from 'react-router-dom'
/** navigate(-1) 的兜底版：react-router 会在 history.state.idx 记录会话内索引，
 *  idx>0 说明应用内还有上层页可回退；否则跳到 fallback 父路由 */
export function goBackOr(navigate: NavigateFunction, fallback: string): void {
  const idx = (window.history.state as { idx?: number } | null)?.idx
  if (typeof idx === 'number' && idx > 0) navigate(-1)
  else navigate(fallback, { replace: true })
}
