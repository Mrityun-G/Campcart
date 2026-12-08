import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeftRight,
  Bell,
  Building2,
  ClipboardList,
  Gauge,
  HandCoins,
  LogOut,
  Menu,
  Moon,
  Package,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'

import { api, type Paged } from '../lib/api'
import { useAuth } from '../lib/auth'
import { humanize } from '../lib/format'
import type { AdminNotification, Dashboard, Permission } from '../lib/types'
import { cx } from './ui'

type NavItem = { to: string; label: string; icon: typeof Gauge; perm: Permission; badge?: number }

export function useTheme(): ['light' | 'dark', () => void] {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('campcart.admin.theme')
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  return [
    theme,
    () =>
      setTheme((t) => {
        const next = t === 'dark' ? 'light' : 'dark'
        localStorage.setItem('campcart.admin.theme', next)
        return next
      }),
  ]
}

export function BrandMark({ size = 44 }: { size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full bg-cobalt text-white"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <span className="display text-center leading-[0.9] tracking-[0.06em]" style={{ fontSize: size * 0.21 }}>
        Camp
        <br />
        Cart
      </span>
    </span>
  )
}

export default function Layout() {
  const { admin, logout, can } = useAuth()
  const [theme, toggleTheme] = useTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  useEffect(() => setMenuOpen(false), [location.pathname])

  // Live queue sizes for the navigation (same real metrics as the dashboard).
  const queues = useQuery({
    queryKey: ['dashboard', 30],
    queryFn: () => api<Dashboard>('/admin/dashboard', { query: { days: 30 } }),
    enabled: can('students.read'),
    refetchInterval: 60_000,
  })
  const notifications = useQuery({
    queryKey: ['admin-notifications', 'badge'],
    queryFn: () => api<Paged<AdminNotification> & { unread: number }>('/admin/notifications', { query: { page_size: 1 } }),
    refetchInterval: 60_000,
  })
  const m = queues.data?.metrics

  const groups: { title: string; items: NavItem[] }[] = [
    { title: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: Gauge, perm: 'students.read' }] },
    {
      title: 'Moderation',
      items: [
        { to: '/students', label: 'Students', icon: Users, perm: 'students.read', badge: m?.students_pending },
        { to: '/listings', label: 'Listings', icon: Package, perm: 'products.review', badge: m?.listings_pending },
        { to: '/complaints', label: 'Complaints', icon: ShieldAlert, perm: 'complaints.manage', badge: m?.complaints_pending },
      ],
    },
    {
      title: 'Marketplace',
      items: [
        { to: '/offers', label: 'Offers', icon: HandCoins, perm: 'offers.read' },
        { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight, perm: 'transactions.read', badge: m?.transactions_disputed },
      ],
    },
    {
      title: 'Governance',
      items: [
        { to: '/audit', label: 'Audit log', icon: ScrollText, perm: 'audit.read' },
        { to: '/universities', label: 'Universities', icon: Building2, perm: 'students.read' },
        { to: '/settings', label: 'Settings', icon: Settings, perm: 'settings.manage' },
        { to: '/admins', label: 'Administrators', icon: UserCog, perm: 'admins.manage' },
      ],
    },
  ]

  const nav = (
    <nav className="flex flex-col gap-6" aria-label="Main">
      {groups.map((g) => {
        const items = g.items.filter((i) => can(i.perm))
        if (!items.length) return null
        return (
          <div key={g.title}>
            <p className="micro mb-2 px-3">{g.title}</p>
            <ul className="flex flex-col gap-0.5">
              {items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.to === '/'}
                    className={({ isActive }) =>
                      cx(
                        'flex items-center gap-3 rounded-full px-3 py-2 text-sm font-medium transition',
                        isActive ? 'bg-ink text-on-ink' : 'text-ink-2 hover:bg-sunken hover:text-ink',
                      )
                    }
                  >
                    <i.icon className="size-4 shrink-0" aria-hidden />
                    <span className="flex-1">{i.label}</span>
                    {i.badge ? (
                      <span className="rounded-full bg-cobalt px-2 py-px text-[11px] font-bold text-white" aria-label={`${i.badge} waiting`}>
                        {i.badge}
                      </span>
                    ) : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      <div>
        <p className="micro mb-2 px-3">You</p>
        <NavLink
          to="/account"
          className={({ isActive }) =>
            cx('flex items-center gap-3 rounded-full px-3 py-2 text-sm font-medium', isActive ? 'bg-ink text-on-ink' : 'text-ink-2 hover:bg-sunken hover:text-ink')
          }
        >
          <ShieldCheck className="size-4" aria-hidden /> Account & security
        </NavLink>
      </div>
    </nav>
  )

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-on-ink">
        Skip to content
      </a>
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-40 w-[260px] overflow-y-auto border-r border-line bg-paper px-4 py-6 transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0',
          menuOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="mb-8 flex items-center justify-between px-2">
          <Link to="/" className="flex items-center gap-3">
            <BrandMark />
            <span>
              <span className="display block text-2xl">CampCart</span>
              <span className="micro">Admin portal</span>
            </span>
          </Link>
          <button type="button" className="rounded-full p-2 lg:hidden" onClick={() => setMenuOpen(false)} aria-label="Close menu">
            <X className="size-5" />
          </button>
        </div>
        {nav}
      </aside>
      {menuOpen ? <div className="fixed inset-0 z-30 bg-ink/40 lg:hidden" onClick={() => setMenuOpen(false)} aria-hidden /> : null}

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-paper/90 px-4 backdrop-blur sm:px-8">
          <button type="button" className="rounded-full p-2 lg:hidden" onClick={() => setMenuOpen(true)} aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <div className="flex-1 truncate text-xs text-ink-3">
            {admin?.university_id ? 'University-scoped access' : 'All universities'}
          </div>
          <TopButton to="/notifications" label="Notifications" count={notifications.data?.unread}>
            <Bell className="size-4.5" />
          </TopButton>
          <button type="button" onClick={toggleTheme} className="rounded-full p-2.5 text-ink-2 hover:bg-sunken hover:text-ink" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
            {theme === 'dark' ? <Sun className="size-4.5" /> : <Moon className="size-4.5" />}
          </button>
          <div className="hidden text-right sm:block">
            <div className="text-sm leading-tight font-semibold">{admin?.full_name}</div>
            <div className="text-xs text-ink-3">{humanize(admin?.role)}</div>
          </div>
          <button type="button" onClick={() => void logout()} className="rounded-full p-2.5 text-ink-2 hover:bg-sunken hover:text-ink" aria-label="Sign out">
            <LogOut className="size-4.5" />
          </button>
        </header>
        <main id="main" className="mx-auto max-w-[1280px] px-4 py-8 sm:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

function TopButton({ to, label, count, children }: { to: string; label: string; count?: number; children: ReactNode }) {
  return (
    <Link to={to} className="relative rounded-full p-2.5 text-ink-2 hover:bg-sunken hover:text-ink" aria-label={count ? `${label} (${count} unread)` : label}>
      {children}
      {count ? (
        <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-cobalt px-1 text-[10px] font-bold text-white">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  )
}

export function RequirePermission({ perm, children }: { perm: Permission; children: ReactNode }) {
  const { can } = useAuth()
  if (!can(perm))
    return (
      <div className="rounded-2xl border border-line bg-surface p-8">
        <ClipboardList className="mb-3 size-6 text-ink-3" aria-hidden />
        <p className="display text-3xl">No access</p>
        <p className="mt-2 text-sm text-ink-2">
          Your administrator role doesn't include <code className="rounded bg-sunken px-1">{perm}</code>. Ask a super admin if you need it.
        </p>
      </div>
    )
  return <>{children}</>
}
