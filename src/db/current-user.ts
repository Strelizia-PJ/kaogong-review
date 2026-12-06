/**
 * 当前用户 id 注入点。
 *
 * 阶段 6 之前未接认证，所有本地行 userId 固定为 'local'（DEFAULT_USER_ID）。
 * 登录后由 auth 桥接（src/auth/useAuth.ts 的 initAuthBridge）调用
 * setCurrentUserId(uid)，此后新写入的行归属该用户；登出时重置回 'local'，
 * 这些行会在下次登录时被 adoptLocalData 认领。
 */

let currentUserId = 'local'
const listeners = new Set<() => void>()

export function setCurrentUserId(uid: string): void {
  if (uid === currentUserId) return
  currentUserId = uid
  listeners.forEach((listener) => listener())
}

export function subscribeCurrentUser(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 登录后只显示当前账号；登出保留本设备数据，仍可离线复习。 */
export function isVisibleToCurrentUser(row: { userId: string }): boolean {
  return currentUserId === 'local' || row.userId === currentUserId
}

export function getCurrentUserId(): string {
  return currentUserId
}
