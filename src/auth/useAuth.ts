import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { DEFAULT_USER_ID, type ReviewAppDb } from '../db/db'
import { setCurrentUserId } from '../db/current-user'
import { getSupabase, isSupabaseConfigured } from '../supabase/client'

export interface AuthUser {
  id: string
  email: string
}

export interface AuthState {
  /** 初始会话探测是否完成；未配置 Supabase 时恒为 true */
  ready: boolean
  user: AuthUser | null
}

function userOf(session: Session | null): AuthUser | null {
  const user = session?.user
  return user ? { id: user.id, email: user.email ?? '' } : null
}

/** 设置页用的登录态 hook；未配置 Supabase 时不建立任何订阅，ready 立即为 true */
export function useAuth(): AuthState {
  const [state, setState] = useState<AuthState>(() =>
    isSupabaseConfigured() ? { ready: false, user: null } : { ready: true, user: null },
  )

  useEffect(() => {
    if (!isSupabaseConfigured()) return
    const supabase = getSupabase()
    let active = true
    let authChanged = false

    void supabase.auth.getSession().then(({ data }) => {
      if (active && !authChanged) setState({ ready: true, user: userOf(data.session) })
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      authChanged = true
      if (active) setState({ ready: true, user: userOf(session) })
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  return state
}

let bridgeStarted = false

/**
 * 在 main.tsx 调用一次：把 Supabase 登录态桥接到本地库。
 *
 * userId 注入语义（个人单用户应用）：
 *   - 登录：setCurrentUserId(uid)，同步调度器等待本地认领完成后再推送；
 *   - 登出：setCurrentUserId('local')，此后新写的行归 'local'，
 *     下次登录时再被认领。
 * 未配置 Supabase 时不订阅任何事件，userId 恒为 'local'（纯本地模式）。
 */
export function initAuthBridge(_db: ReviewAppDb): void {
  if (bridgeStarted) return
  bridgeStarted = true
  if (!isSupabaseConfigured()) return

  getSupabase().auth.onAuthStateChange((event, session) => {
    const uid = session?.user?.id
    if (uid) {
      setCurrentUserId(uid)
      // 邮件重置密码链接落地：带到设置页显示「设置新密码」表单
      if (event === 'PASSWORD_RECOVERY') {
        window.location.assign('/settings?recovery=1')
      }
    } else {
      setCurrentUserId(DEFAULT_USER_ID)
    }
  })
}
