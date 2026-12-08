import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { api, ApiError, resumeSession, session } from './api'
import type { Admin, LoginResponse, Permission } from './types'

type LoginResult = { ok: true } | { ok: false; mfaRequired: true }

type AuthState = {
  admin: Admin | null
  status: 'loading' | 'ready'
  login: (email: string, password: string, otp?: string) => Promise<LoginResult>
  logout: () => Promise<void>
  refreshProfile: () => Promise<void>
  can: (...perms: Permission[]) => boolean
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<Admin | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready'>('loading')
  const qc = useQueryClient()

  // Restore an existing session after a reload.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        if (session.hasRefreshToken() && (await resumeSession())) {
          const me = await api<Admin>('/admin/auth/me')
          if (alive) setAdmin(me)
        }
      } catch {
        session.clear()
      } finally {
        if (alive) setStatus('ready')
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  // Session revoked/expired server-side (e.g. deactivated, MFA enabled elsewhere).
  useEffect(
    () =>
      session.onExpired(() => {
        setAdmin(null)
        qc.clear()
      }),
    [qc],
  )

  const login = useCallback(async (email: string, password: string, otp?: string): Promise<LoginResult> => {
    try {
      const res = await api<LoginResponse>('/admin/auth/login', {
        method: 'POST',
        body: { email, password, ...(otp ? { otp } : {}) },
        noAuthRetry: true,
      })
      session.setTokens(res)
      setAdmin(res.admin)
      return { ok: true }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'mfa_required') return { ok: false, mfaRequired: true }
      throw e
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      await api('/admin/auth/logout', { method: 'POST', noAuthRetry: true })
    } catch {
      /* the local session is cleared regardless */
    }
    session.clear()
    setAdmin(null)
    qc.clear()
  }, [qc])

  const refreshProfile = useCallback(async () => {
    setAdmin(await api<Admin>('/admin/auth/me'))
  }, [])

  const can = useCallback(
    (...perms: Permission[]) => !!admin && perms.every((p) => admin.permissions.includes(p)),
    [admin],
  )

  const value = useMemo(
    () => ({ admin, status, login, logout, refreshProfile, can }),
    [admin, status, login, logout, refreshProfile, can],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
