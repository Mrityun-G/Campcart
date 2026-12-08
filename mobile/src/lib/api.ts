/**
 * CampCart API client (mobile).
 *
 * - Access token (15 min) is kept in memory only.
 * - Refresh token is stored in the platform keystore (expo-secure-store: iOS Keychain /
 *   Android Keystore). SecureStore does not exist on web, so on web the refresh token lives in
 *   memory only (closing the tab signs you out) — we never put it in localStorage.
 * - All requests share ONE in-flight refresh when the access token expires.
 */
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')

const REFRESH_KEY = 'campcart.refresh'
const isWeb = Platform.OS === 'web'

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
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {}
    if (Array.isArray(this.details)) for (const d of this.details as FieldError[]) if (d?.field) out[d.field] = d.message
    return out
  }
}

export type Tokens = { access_token: string; refresh_token: string }

let accessToken: string | null = null
let webRefresh: string | null = null
let refreshing: Promise<boolean> | null = null
const expiredListeners = new Set<() => void>()

export const tokenStore = {
  async getRefresh(): Promise<string | null> {
    if (isWeb) return webRefresh
    return SecureStore.getItemAsync(REFRESH_KEY)
  },
  async set(t: Tokens): Promise<void> {
    accessToken = t.access_token
    if (isWeb) webRefresh = t.refresh_token
    else await SecureStore.setItemAsync(REFRESH_KEY, t.refresh_token)
  },
  async clear(): Promise<void> {
    accessToken = null
    webRefresh = null
    if (!isWeb) await SecureStore.deleteItemAsync(REFRESH_KEY)
  },
  get access() {
    return accessToken
  },
  onExpired(fn: () => void): () => void {
    expiredListeners.add(fn)
    return () => {
      expiredListeners.delete(fn)
    }
  },
}

export type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>

export function buildUrl(path: string, query?: Query): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === '') continue
    const values = Array.isArray(v) ? v : [v]
    for (const x of values) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(x))}`)
  }
  return API_URL + path + (parts.length ? `?${parts.join('&')}` : '')
}

/** Local-storage media URLs are API-relative and already signed; Supabase ones are absolute. */
export function mediaUrl(u: string | null | undefined): string | undefined {
  if (!u) return undefined
  return u.startsWith('/') ? API_URL + u : u
}

async function parseError(res: Response): Promise<ApiError> {
  let code = `http_${res.status}`
  let message = 'Something went wrong. Please try again.'
  let details: unknown
  try {
    const body = await res.json()
    if (body?.error) {
      code = body.error.code ?? code
      message = body.error.message ?? message
      details = body.error.details
    }
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, code, message, details)
}

async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const rt = await tokenStore.getRefresh()
        if (!rt) return false
        const res = await fetch(API_URL + '/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        })
        if (!res.ok) return false
        await tokenStore.set((await res.json()) as Tokens)
        return true
      } catch {
        return false
      } finally {
        setTimeout(() => (refreshing = null), 0)
      }
    })()
  }
  return refreshing
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  query?: Query
  body?: unknown
  noAuthRetry?: boolean
}

async function send(path: string, opts: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  let body: BodyInit | undefined
  if (opts.body instanceof FormData) body = opts.body
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  try {
    return await fetch(buildUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body })
  } catch {
    throw new ApiError(0, 'network_error', "Can't reach CampCart. Check your internet connection and try again.")
  }
}

export async function request(path: string, opts: RequestOptions = {}): Promise<Response> {
  let res = await send(path, opts)
  if (res.status === 401 && !opts.noAuthRetry) {
    if (await refreshSession()) res = await send(path, opts)
    if (res.status === 401) {
      await tokenStore.clear()
      expiredListeners.forEach((fn) => fn())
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

export async function resumeSession(): Promise<boolean> {
  if (accessToken) return true
  return refreshSession()
}

/** A picked file, as returned by expo-image-picker / expo-document-picker. */
export type LocalFile = { uri: string; name?: string | null; mimeType?: string | null; file?: Blob | null }

/**
 * Build multipart form data for a local file. On iOS/Android React Native's fetch streams the
 * file from its URI ({ uri, name, type }); on web we must append a real Blob.
 */
export async function fileFormData(file: LocalFile, fields: Record<string, string | undefined> = {}): Promise<FormData> {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') fd.append(k, v)
  const name = file.name || file.uri.split('/').pop() || 'upload'
  const type = file.mimeType || guessMime(name)
  if (isWeb) {
    const blob = file.file ?? (await (await fetch(file.uri)).blob())
    fd.append('file', blob, name)
  } else {
    fd.append('file', { uri: file.uri, name, type } as unknown as Blob)
  }
  return fd
}

export function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  return (
    { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', pdf: 'application/pdf' }[
      ext ?? ''
    ] ?? 'application/octet-stream'
  )
}

export async function upload<T = unknown>(path: string, file: LocalFile, fields?: Record<string, string | undefined>): Promise<T> {
  return api<T>(path, { method: 'POST', body: await fileFormData(file, fields) })
}

export type Paged<T> = { items: T[]; total: number; page: number; page_size: number; has_more: boolean }

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const f = Object.values(e.fieldErrors)
    return f.length ? f.join('\n') : e.message
  }
  return 'Something went wrong. Please try again.'
}
