/**
 * Student session: who is signed in, and whether they are browsing as a buyer or managing as a seller.
 */
import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { api, resumeSession, tokenStore } from './api'
import { getPref, setPref } from './prefs'
import { registerForPush, unregisterPush } from './push'
import type { AuthResponse, Me, Role } from './types'

export type Mode = 'buyer' | 'seller'
type Status = 'loading' | 'signedOut' | 'signedIn'

type AuthValue = {
  status: Status
  me: Me | null
  mode: Mode
  /** Store tokens from /auth/login or /auth/verify-email. */
  signIn(res: AuthResponse): Promise<void>
  signOut(everywhere?: boolean): Promise<void>
  refreshMe(): Promise<Me | null>
  setMe(me: Me): void
  setMode(m: Mode): Promise<void>
  hasRole(r: Role): boolean
  verified: boolean
}

const Ctx = createContext<AuthValue | null>(null)
const MODE_KEY = 'campcart.mode'

export function pickMode(roles: Role[], saved: string | null): Mode {
  if (saved === 'seller' && roles.includes('seller')) return 'seller'
  if (saved === 'buyer' && roles.includes('buyer')) return 'buyer'
  return roles.includes('buyer') ? 'buyer' : 'seller'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [status, setStatus] = useState<Status>('loading')
  const [me, setMeState] = useState<Me | null>(null)
  const [mode, setModeState] = useState<Mode>('buyer')

  const applyMe = useCallback(async (m: Me) => {
    setMeState(m)
    setModeState(pickMode(m.roles, await getPref(MODE_KEY)))
    setStatus('signedIn')
    if (m.status === 'verified') void registerForPush(false) // only if permission was granted before
  }, [])

  const reset = useCallback(() => {
    setMeState(null)
    setStatus('signedOut')
    qc.clear()
  }, [qc])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        if (await resumeSession()) {
          const m = await api<Me>('/students/me')
          if (!cancelled) await applyMe(m)
          return
        }
      } catch {
        /* fall through to signed out */
      }
      if (!cancelled) setStatus('signedOut')
    })()
    const off = tokenStore.onExpired(reset)
    return () => {
      cancelled = true
      off()
    }
  }, [applyMe, reset])

  const signIn = useCallback(
    async (res: AuthResponse) => {
      await tokenStore.set(res)
      await applyMe(res.student)
    },
    [applyMe],
  )

  const signOut = useCallback(
    async (everywhere = false) => {
      await unregisterPush()
      try {
        await api(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST', noAuthRetry: true })
      } catch {
        /* the local session is cleared regardless */
      }
      await tokenStore.clear()
      reset()
    },
    [reset],
  )

  const refreshMe = useCallback(async () => {
    try {
      const m = await api<Me>('/students/me')
      setMeState(m)
      setModeState((cur) => pickMode(m.roles, cur))
      return m
    } catch {
      return null
    }
  }, [])

  const setMode = useCallback(async (m: Mode) => {
    setModeState(m)
    await setPref(MODE_KEY, m)
  }, [])

  const value = useMemo<AuthValue>(
    () => ({
      status,
      me,
      mode,
      signIn,
      signOut,
      refreshMe,
      setMe: (m: Me) => {
        setMeState(m)
        setModeState((cur) => pickMode(m.roles, cur))
      },
      setMode,
      hasRole: (r: Role) => !!me?.roles.includes(r),
      verified: me?.status === 'verified',
    }),
    [status, me, mode, signIn, signOut, refreshMe, setMode],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>')
  return v
}
