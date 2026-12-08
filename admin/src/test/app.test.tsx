import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeQueryClient, TestApp } from '../App'
import { session } from '../lib/api'
import { ROLE_DEFAULTS, type Admin, type Dashboard } from '../lib/types'

const series = (n: number, v = 0) => Array.from({ length: n }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, value: v }))

const dashboard: Dashboard = {
  generated_at: '2026-12-08T10:00:00Z',
  scope_university_id: null,
  metrics: {
    students_total: 42,
    students_verified: 30,
    students_pending: 7,
    students_suspended: 1,
    students_blocked: 0,
    sellers_total: 12,
    buyers_total: 20,
    listings_active: 18,
    listings_pending: 5,
    listings_approved_all_time: 25,
    listings_rejected: 2,
    listings_reserved: 3,
    listings_sold: 4,
    offers_active: 9,
    negotiations_active: 4,
    transactions_total: 11,
    transactions_live: 5,
    transactions_completed: 4,
    transactions_cancelled: 2,
    transactions_disputed: 1,
    confirmed_value: 12500,
    reported_users: 1,
    reported_products: 2,
    complaints_pending: 3,
  },
  charts: {
    registrations: series(30, 1),
    listings: series(30),
    buyer_activity: series(30),
    seller_activity: series(30),
    transaction_volume: series(30),
    completed_sales: series(30),
    reports: series(30),
    categories: [{ name: 'Smart Watches', value: 6 }],
  },
}

function admin(role: Admin['role'], mfa = false): Admin {
  return { id: 'a1', email: `${role}@ops.campcart.in`, full_name: `Test ${role}`, role, university_id: null, permissions: ROLE_DEFAULTS[role], mfa_enabled: mfa, last_login_at: null }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** A tiny fake of the admin API, enough for routing/auth flows. */
function fakeApi(who: Admin, opts: { mfa?: boolean } = {}) {
  const calls: { url: string; body?: unknown }[] = []
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url: url.pathname + url.search, body })
    switch (url.pathname) {
      case '/admin/auth/login':
        if (opts.mfa && !body.otp) return json({ error: { code: 'mfa_required', message: 'Enter the 6-digit code' } }, 401)
        if (body.password !== 'AdminPass123') return json({ error: { code: 'invalid_credentials', message: 'Incorrect email or password' } }, 401)
        return json({ access_token: 'A', refresh_token: 'R', admin: who })
      case '/admin/dashboard':
        return json(dashboard)
      case '/admin/notifications':
        return json({ items: [], total: 0, page: 1, page_size: 1, has_more: false, unread: 2 })
      default:
        return json({ error: { code: 'not_found', message: 'Not found' } }, 404)
    }
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

afterEach(() => {
  session.clear()
  vi.unstubAllGlobals()
})

async function signIn(user: ReturnType<typeof userEvent.setup>, password = 'AdminPass123') {
  await user.type(await screen.findByLabelText(/work email/i), 'super@ops.campcart.in')
  await user.type(screen.getByLabelText(/^password/i), password)
  await user.click(screen.getByRole('button', { name: /continue/i }))
}

describe('admin portal', () => {
  it('redirects to sign-in, shows API errors, then lands on the live dashboard', async () => {
    fakeApi(admin('super_admin'))
    const user = userEvent.setup()
    render(<TestApp path="/students" client={makeQueryClient()} />)
    await signIn(user, 'wrong-password1')
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password')
    await user.clear(screen.getByLabelText(/^password/i))
    await user.type(screen.getByLabelText(/^password/i), 'AdminPass123')
    await user.click(screen.getByRole('button', { name: /continue/i }))
    // Returned to the page originally requested.
    expect(await screen.findByRole('heading', { name: /students/i, level: 1 })).toBeInTheDocument()
  })

  it('renders dashboard numbers straight from the API', async () => {
    fakeApi(admin('super_admin'))
    const user = userEvent.setup()
    render(<TestApp path="/" client={makeQueryClient()} />)
    await signIn(user)
    const queues = await screen.findByRole('region', { name: 'Action queues' })
    expect(within(queues).getByText('Students to verify').closest('a')).toHaveTextContent('7')
    expect(within(queues).getByText('Listings to review').closest('a')).toHaveTextContent('5')
    expect(screen.getByText('₹12,500', { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /notifications \(2 unread\)/i })).toBeInTheDocument()
  })

  it('asks for the authenticator code when MFA is on', async () => {
    const calls = fakeApi(admin('moderator', true), { mfa: true })
    const user = userEvent.setup()
    render(<TestApp path="/" client={makeQueryClient()} />)
    await signIn(user)
    const code = await screen.findByLabelText(/authenticator code/i)
    await user.type(code, '123456')
    await user.click(screen.getByRole('button', { name: /verify & sign in/i }))
    await screen.findByRole('heading', { name: /overview/i })
    const logins = calls.filter((c) => c.url === '/admin/auth/login')
    expect(logins).toHaveLength(2)
    expect(logins[1].body).toMatchObject({ otp: '123456' })
  })

  it('hides navigation and blocks pages the role is not allowed to use', async () => {
    fakeApi(admin('support'))
    const user = userEvent.setup()
    render(<TestApp path="/settings" client={makeQueryClient()} />)
    await signIn(user)
    expect(await screen.findByText(/no access/i)).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).queryByRole('link', { name: /settings/i })).toBeNull()
    expect(within(nav).queryByRole('link', { name: /listings/i })).toBeNull()
    expect(within(nav).getByRole('link', { name: /complaints/i })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/restoring your session/i)).toBeNull())
  })
})
