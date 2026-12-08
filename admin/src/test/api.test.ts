import { afterEach, describe, expect, it, vi } from 'vitest'

import { api, ApiError, API_URL, buildUrl, mediaUrl, session } from '../lib/api'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  session.clear()
  vi.unstubAllGlobals()
})

describe('url helpers', () => {
  it('drops empty query values and repeats arrays', () => {
    const u = new URL(buildUrl('/admin/students', { q: '', status: 'verified', page: 2, missing: undefined, tag: ['a', 'b'], flag: false }))
    expect(u.pathname).toBe('/admin/students')
    expect(u.searchParams.get('q')).toBeNull()
    expect(u.searchParams.get('status')).toBe('verified')
    expect(u.searchParams.get('page')).toBe('2')
    expect(u.searchParams.getAll('tag')).toEqual(['a', 'b'])
    expect(u.searchParams.get('flag')).toBe('false')
  })

  it('resolves API-relative media URLs but leaves signed absolute URLs alone', () => {
    expect(mediaUrl('/media/product-media/x.jpg?exp=1&sig=a')).toBe(`${API_URL}/media/product-media/x.jpg?exp=1&sig=a`)
    expect(mediaUrl('https://xyz.supabase.co/storage/v1/object/sign/a')).toBe('https://xyz.supabase.co/storage/v1/object/sign/a')
    expect(mediaUrl(null)).toBeUndefined()
  })
})

describe('api()', () => {
  it('sends the bearer token and parses the error envelope', async () => {
    session.setTokens({ access_token: 'A1', refresh_token: 'R1' })
    const fetchMock = vi.fn(async () =>
      json({ error: { code: 'validation_error', message: 'Some fields are invalid', details: [{ field: 'reason', message: 'too short' }] } }, 422),
    )
    vi.stubGlobal('fetch', fetchMock)
    const err = (await api('/admin/students/x/suspend', { method: 'POST', body: { reason: 'no' } }).catch((e: unknown) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(err.fieldErrors).toEqual({ reason: 'too short' })
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer A1')
    expect(init.body).toBe(JSON.stringify({ reason: 'no' }))
  })

  it('refreshes once for concurrent 401s and retries with the new token', async () => {
    session.setTokens({ access_token: 'old', refresh_token: 'R1' })
    let refreshCalls = 0
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/auth/refresh')) {
        refreshCalls++
        expect(JSON.parse(String(init?.body))).toEqual({ refresh_token: 'R1' })
        await new Promise((r) => setTimeout(r, 10))
        return json({ access_token: 'new', refresh_token: 'R2' })
      }
      const auth = (init?.headers as Record<string, string>).Authorization
      return auth === 'Bearer new' ? json({ ok: url }) : json({ error: { code: 'token_expired', message: 'expired' } }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)
    const [a, b] = await Promise.all([api<{ ok: string }>('/admin/dashboard'), api<{ ok: string }>('/admin/students')])
    expect(refreshCalls).toBe(1)
    expect(a.ok).toContain('/admin/dashboard')
    expect(b.ok).toContain('/admin/students')
    expect(session.accessToken).toBe('new')
    expect(sessionStorage.getItem('campcart.admin.refresh')).toBe('R2')
  })

  it('expires the session when the refresh token is rejected', async () => {
    session.setTokens({ access_token: 'old', refresh_token: 'R1' })
    const expired = vi.fn()
    const off = session.onExpired(expired)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/refresh') ? json({ error: { code: 'session_expired', message: 'Session expired' } }, 401) : json({ error: { code: 'token_expired', message: 'x' } }, 401),
      ),
    )
    await expect(api('/admin/dashboard')).rejects.toBeInstanceOf(ApiError)
    expect(expired).toHaveBeenCalledOnce()
    expect(session.hasRefreshToken()).toBe(false)
    expect(session.accessToken).toBeNull()
    off()
  })

  it('does not try to refresh on the login call itself', async () => {
    const fetchMock = vi.fn(async () => json({ error: { code: 'invalid_credentials', message: 'Incorrect email or password' } }, 401))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/admin/auth/login', { method: 'POST', body: {}, noAuthRetry: true })).rejects.toMatchObject({ code: 'invalid_credentials' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
