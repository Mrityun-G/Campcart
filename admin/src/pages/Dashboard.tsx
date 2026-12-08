import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Check } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import { BarList, ChartCard, ColumnChart, LineChart } from '../components/charts'
import { cx, ErrorState, Loading, PageHeader } from '../components/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { compactMoney, compactNumber, count, dateTime, money, shortDay } from '../lib/format'
import type { Dashboard as DashboardData, SeriesPoint } from '../lib/types'

const RANGES = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 180, label: 'Last 180 days' },
]

function sum(s: SeriesPoint[]) {
  return s.reduce((a, b) => a + b.value, 0)
}

function seriesTable(name: string, s: SeriesPoint[], fmt: (v: number) => string = count) {
  return { columns: ['Day', name], rows: s.map((p) => [shortDay(p.date), fmt(p.value)]) }
}

/** Stat tile: label (sentence case) · value (sans semibold, auto-compact) · optional caption/link. */
function Stat({ label, value, caption, to }: { label: string; value: string; caption?: ReactNode; to?: string }) {
  const body = (
    <>
      <p className="text-xs text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink">{value}</p>
      {caption ? <p className="mt-0.5 text-xs text-ink-3">{caption}</p> : null}
    </>
  )
  return to ? (
    <Link to={to} className="group rounded-xl p-3 transition hover:bg-sunken">
      {body}
    </Link>
  ) : (
    <div className="rounded-xl p-3">{body}</div>
  )
}

function QueueTile({ label, value, to, hint }: { label: string; value: number; to: string; hint: string }) {
  return (
    <Link
      to={to}
      className={cx(
        'group flex flex-col justify-between rounded-2xl border p-5 transition',
        value > 0 ? 'border-line-strong bg-surface hover:bg-sunken' : 'border-line bg-surface/60 hover:bg-sunken',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="micro">{label}</p>
        <ArrowUpRight className="size-4 text-ink-3 transition group-hover:text-cobalt-ink" aria-hidden />
      </div>
      <p className="mt-4 text-4xl font-semibold text-ink">{count(value)}</p>
      <p className="mt-1 text-xs text-ink-3">{value > 0 ? hint : 'All clear'}</p>
    </Link>
  )
}

export default function Dashboard() {
  const { can } = useAuth()
  const [days, setDays] = useState(30)
  const q = useQuery({
    queryKey: ['dashboard', days],
    queryFn: () => api<DashboardData>('/admin/dashboard', { query: { days } }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })

  if (q.isPending) return <Loading label="Loading dashboard" />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const { metrics: m, charts: c } = q.data
  const fetching = q.isFetching && q.isPlaceholderData

  return (
    <>
      <PageHeader
        title="Overview"
        description={
          <>
            Live figures from the database{q.data.scope_university_id ? ' for your university' : ' across all universities'}. Updated{' '}
            {dateTime(q.data.generated_at)}.
          </>
        }
      />

      {/* 1 — what needs a human now */}
      <section aria-label="Action queues" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <QueueTile label="Students to verify" value={m.students_pending} to="/students?tab=pending_verification" hint="Enrollment checks waiting" />
        {can('products.review') ? (
          <QueueTile label="Listings to review" value={m.listings_pending} to="/listings" hint="Not visible to buyers until approved" />
        ) : null}
        {can('complaints.manage') ? (
          <QueueTile label="Open complaints" value={m.complaints_pending} to="/complaints" hint="Reports awaiting a decision" />
        ) : null}
        {can('transactions.read') ? (
          <QueueTile label="Disputed deals" value={m.transactions_disputed} to="/transactions?tab=disputed" hint="Buyer or seller raised a dispute" />
        ) : null}
      </section>

      {/* 2 — the one number this view leads with */}
      <section className="mt-8 grid gap-6 rounded-2xl border border-line bg-surface p-6 lg:grid-cols-[1.2fr_2fr]" aria-label="Marketplace totals">
        <div className="border-b border-line pb-6 lg:border-r lg:border-b-0 lg:pr-6 lg:pb-0">
          <p className="text-sm text-ink-2">Completed deals, party-confirmed value</p>
          <p className="mt-2 text-[56px] leading-none font-semibold tracking-tight text-ink">
            {m.confirmed_value ? compactMoney(m.confirmed_value) : '₹0'}
          </p>
          <p className="mt-3 text-xs text-ink-3">
            {count(m.transactions_completed)} completed exchanges · exact total {money(m.confirmed_value ?? 0)}. Payments are settled offline
            between students and confirmed by both; CampCart does not process or verify them.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          <Stat label="Registered students" value={compactNumber(m.students_total)} caption={`${count(m.students_verified)} verified`} to="/students" />
          <Stat label="Suspended or blocked" value={compactNumber(m.students_suspended + m.students_blocked)} to="/students?tab=restricted" />
          <Stat label="Active sellers" value={compactNumber(m.sellers_total)} caption="have listed an item" />
          <Stat label="Active buyers" value={compactNumber(m.buyers_total)} caption="have made an offer" />
          <Stat label="Live listings" value={compactNumber(m.listings_active)} caption={`${count(m.listings_reserved)} reserved`} />
          <Stat label="Approved, all time" value={compactNumber(m.listings_approved_all_time)} caption={`${count(m.listings_rejected)} rejected or sent back`} />
          <Stat label="Open offers" value={compactNumber(m.offers_active)} caption={`${count(m.negotiations_active)} in negotiation`} to="/offers" />
          <Stat label="Deals in progress" value={compactNumber(m.transactions_live)} caption={`${count(m.transactions_cancelled)} cancelled`} to="/transactions" />
          <Stat label="Items sold" value={compactNumber(m.listings_sold)} />
          <Stat label="All deals" value={compactNumber(m.transactions_total)} />
          <Stat label="Reported students" value={compactNumber(m.reported_users)} to="/complaints" />
          <Stat label="Reported listings" value={compactNumber(m.reported_products)} to="/complaints" />
        </div>
      </section>

      <div className="mt-6">
        <ChartCard
          title="Live listings by category"
          summary={`${count(c.categories.reduce((a, b) => a + b.value, 0))} approved, reserved or sold listings`}
          table={{ columns: ['Category', 'Listings'], rows: c.categories.map((x) => [x.name, x.value]) }}
        >
          <BarList data={c.categories} />
        </ChartCard>
      </div>

      {/* 3 — trends: one filter row scopes every chart below it */}
      <section className="mt-12" aria-label="Trends">
        <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-line-strong pb-4">
          <h2 className="display mr-4 text-3xl">Trends</h2>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Date range">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                role="radio"
                aria-checked={days === r.days}
                onClick={() => setDays(r.days)}
                className={cx(
                  'flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition',
                  days === r.days ? 'bg-ink text-on-ink' : 'border border-line text-ink-2 hover:border-line-strong hover:text-ink',
                )}
              >
                {days === r.days ? <Check className="size-4 stroke-[3]" aria-hidden /> : null}
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title="New registrations" summary={`${count(sum(c.registrations))} students signed up`} table={seriesTable('Registrations', c.registrations)} fetching={fetching}>
            <ColumnChart data={c.registrations} seriesName="Registrations" />
          </ChartCard>
          <ChartCard
            title="Active buyers and sellers per day"
            summary="Distinct students making offers vs. submitting listings"
            fetching={fetching}
            table={{
              columns: ['Day', 'Buyers', 'Sellers'],
              rows: c.buyer_activity.map((p, i) => [shortDay(p.date), p.value, c.seller_activity[i]?.value ?? 0]),
            }}
          >
            <LineChart
              series={[
                { key: 'buyers', name: 'Buyers', color: 'var(--cc-series-1)', data: c.buyer_activity },
                { key: 'sellers', name: 'Sellers', color: 'var(--cc-series-2)', data: c.seller_activity },
              ]}
            />
          </ChartCard>
          <ChartCard title="Listings submitted" summary={`${count(sum(c.listings))} submitted for review`} table={seriesTable('Listings', c.listings)} fetching={fetching}>
            <ColumnChart data={c.listings} seriesName="Listings submitted" />
          </ChartCard>
          <ChartCard title="Deals started" summary={`${count(sum(c.transaction_volume))} offers accepted`} table={seriesTable('Deals', c.transaction_volume)} fetching={fetching}>
            <ColumnChart data={c.transaction_volume} seriesName="Deals started" />
          </ChartCard>
          <ChartCard
            title="Completed sales value"
            summary={`${money(sum(c.completed_sales))} confirmed by both parties`}
            table={seriesTable('Value', c.completed_sales, money)}
            fetching={fetching}
          >
            <ColumnChart data={c.completed_sales} seriesName="Completed sales" format={money} money />
          </ChartCard>
          <ChartCard title="Reports filed" summary={`${count(sum(c.reports))} reports from students`} table={seriesTable('Reports', c.reports)} fetching={fetching}>
            <ColumnChart data={c.reports} seriesName="Reports" />
          </ChartCard>
        </div>
      </section>
    </>
  )
}
