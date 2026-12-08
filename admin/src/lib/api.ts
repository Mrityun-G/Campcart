/**
 * CampCart API client for the admin portal.
 *
 * - Access tokens (15 min) live in memory only.
 * - The refresh token lives in sessionStorage: it survives a reload of the tab but is
 *   discarded when the tab/browser closes, and it is never sent anywhere except /admin/auth/refresh.
 * - A 401 triggers ONE refresh attempt shared by all in-flight requests (single flight).
 */
export const API_URL: string = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')

const REFRESH_KEY = 'campcart.admin.refresh'

export type FieldError = { field: string; message: string }

export class ApiError extends Error {
  status: number
  code: string
  details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }

  /** Field-level validation messages, keyed by field name (422 responses). */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {}
    const out: Record<string, string> = {}
    for (const d of this.details as FieldError[]) if (d && d.field) out[d.field] = d.message
    return out
  }
}

type Tokens = { access_token: string; refresh_token: string }

let accessToken: string | null = null
let refreshing: Promise<boolean> | null = null
const sessionListeners = new Set<() => void>()

export const session = {
  setTokens(t: Tokens) {
    accessToken = t.access_token
    sessionStorage.setItem(REFRESH_KEY, t.refresh_token)
  },
  clear() {
    accessToken = null
    sessionStorage.removeItem(REFRESH_KEY)
  },
  hasRefreshToken() {
    return !!sessionStorage.getItem(REFRESH_KEY)
  },
  get accessToken() {
    return accessToken
  },
  /** Called when the session can no longer be renewed (expired, revoked, deactivated). */
  onExpired(fn: () => void): () => void {
    sessionListeners.add(fn)
    return () => {
      sessionListeners.delete(fn)
    }
  },
}

export type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>

export function buildUrl(path: string, query?: Query): string {
  const url = new URL(API_URL + path)
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, String(x)))
    else url.searchParams.set(k, String(v))
  }
  return url.toString()
}

/** Media URLs from the API are either absolute (Supabase signed URLs) or API-relative (local storage). */
export function mediaUrl(u: string | null | undefined): string | undefined {
  if (!u) return undefined
  return u.startsWith('/') ? API_URL + u : u
}

async function parseError(res: Response): Promise<ApiError> {
  let code = `http_${res.status}`
  let message = res.statusText || 'Request failed'
  let details: unknown
  try {
    const body = await res.json()
    if (body?.error) {
      code = body.error.code ?? code
      message = body.error.message ?? message
      details = body.error.details
    }
  } catch {
    /* non-JSON error body */
  }
  if (res.status === 429) message = message || 'Too many requests — please wait a moment.'
  return new ApiError(res.status, code, message, details)
}

async function refreshSession(): Promise<boolean> {
  const rt = sessionStorage.getItem(REFRESH_KEY)
  if (!rt) return false
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(API_URL + '/admin/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        })
        if (!res.ok) return false
        session.setTokens((await res.json()) as Tokens)
        return true
      } catch {
        return false
      } finally {
        // Let the next 401 start a fresh attempt.
        setTimeout(() => (refreshing = null), 0)
      }
    })()
  }
  return refreshing
}

function expire() {
  session.clear()
  sessionListeners.forEach((fn) => fn())
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  query?: Query
  body?: unknown
  /** Skip the automatic refresh-and-retry (used by the login call itself). */
  noAuthRetry?: boolean
  signal?: AbortSignal
}

async function send(path: string, opts: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = {}
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  let body: BodyInit | undefined
  if (opts.body instanceof FormData) body = opts.body
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  return fetch(buildUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body, signal: opts.signal })
}

export async function request(path: string, opts: RequestOptions = {}): Promise<Response> {
  let res = await send(path, opts)
  if (res.status === 401 && !opts.noAuthRetry) {
    if (await refreshSession()) res = await send(path, opts)
    if (res.status === 401) {
      expire()
      throw await parseError(res)
    }
  }
  if (!res.ok) throw await parseError(res)
  return res
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await request(path, opts)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** Restore a session after a page reload using the stored refresh token. */
export async function resumeSession(): Promise<boolean> {
  if (accessToken) return true
  return refreshSession()
}

/** Download an authenticated file (e.g. the audit CSV) without exposing the token in a URL. */
export async function download(path: string, query: Query | undefined, filename: string): Promise<void> {
  const res = await request(path, { query })
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export type Paged<T> = { items: T[]; total: number; page: number; page_size: number; has_more: boolean }
