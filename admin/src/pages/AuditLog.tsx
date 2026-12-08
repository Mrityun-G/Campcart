import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronDown, Download } from 'lucide-react'
import { Fragment, useState } from 'react'

import { Button, EmptyState, ErrorState, errorMessage, Field, Input, Loading, PageHeader, Pagination, Select, StatusBadge, Table, Td, useToast } from '../components/ui'
import { api, download, type Paged, type Query } from '../lib/api'
import { dateTime, humanize } from '../lib/format'
import type { AuditRow } from '../lib/types'

const PAGE_SIZE = 50
type Filters = { date_from: string; date_to: string; actor_role: string; action: string; entity_type: string; entity_id: string; severity: string }
const EMPTY: Filters = { date_from: '', date_to: '', actor_role: '', action: '', entity_type: '', entity_id: '', severity: '' }

function toQuery(f: Filters): Query {
  return {
    ...f,
    // Calendar inputs are local dates; send full-day bounds as ISO instants.
    date_from: f.date_from ? new Date(`${f.date_from}T00:00:00`).toISOString() : undefined,
    date_to: f.date_to ? new Date(`${f.date_to}T23:59:59.999`).toISOString() : undefined,
  }
}

export default function AuditLog() {
  const [draft, setDraft] = useState<Filters>(EMPTY)
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const toast = useToast()
  const q = useQuery({
    queryKey: ['audit', filters, page],
    queryFn: () => api<Paged<AuditRow>>('/admin/audit-logs', { query: { ...toQuery(filters), page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  const field = (k: keyof Filters) => ({ value: draft[k], onChange: (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value })) })

  return (
    <>
      <PageHeader
        title="Audit log"
        count={q.data?.total}
        description="Append-only. Entries cannot be edited or deleted — not even by the database owner — and are kept for at least 365 days."
        actions={
          <Button
            variant="primary"
            icon={<Download className="size-4" />}
            loading={exporting}
            onClick={async () => {
              setExporting(true)
              try {
                await download('/admin/audit-logs/export', toQuery(filters), `campcart-audit-${new Date().toISOString().slice(0, 10)}.csv`)
              } catch (e) {
                toast(errorMessage(e), 'danger')
              } finally {
                setExporting(false)
              }
            }}
          >
            Export CSV
          </Button>
        }
      />
      <form
        className="mb-5 grid gap-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8"
        onSubmit={(e) => {
          e.preventDefault()
          setPage(1)
          setFilters(draft)
        }}
        aria-label="Audit log filters"
      >
        <Field label="From" htmlFor="f-from">
          <Input id="f-from" type="date" {...field('date_from')} />
        </Field>
        <Field label="To" htmlFor="f-to">
          <Input id="f-to" type="date" {...field('date_to')} />
        </Field>
        <Field label="Actor" htmlFor="f-actor">
          <Select id="f-actor" {...field('actor_role')}>
            <option value="">Anyone</option>
            <option value="admin">Admin</option>
            <option value="student">Student</option>
            <option value="system">System</option>
            <option value="anonymous">Anonymous</option>
          </Select>
        </Field>
        <Field label="Action starts with" htmlFor="f-action">
          <Input id="f-action" placeholder="admin.product_" {...field('action')} />
        </Field>
        <Field label="Entity type" htmlFor="f-etype">
          <Input id="f-etype" placeholder="product" {...field('entity_type')} />
        </Field>
        <Field label="Entity id" htmlFor="f-eid">
          <Input id="f-eid" placeholder="UUID" {...field('entity_id')} />
        </Field>
        <Field label="Severity" htmlFor="f-sev">
          <Select id="f-sev" {...field('severity')}>
            <option value="">Any</option>
            <option value="critical">Critical</option>
            <option value="warning,critical">Warning or worse</option>
            <option value="notice">Notice</option>
            <option value="info">Info</option>
          </Select>
        </Field>
        <div className="flex items-end gap-2">
          <Button type="submit" variant="primary" className="flex-1">
            Apply
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setDraft(EMPTY)
              setFilters(EMPTY)
              setPage(1)
            }}
          >
            Reset
          </Button>
        </div>
      </form>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState title="No entries" body="Nothing matches these filters." />
      ) : (
        <div className={q.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table label="Audit log" head={['When', 'Actor', 'Action', 'Entity', 'Severity', 'Reason', '']}>
            {q.data.items.map((r) => (
              <Fragment key={r.id}>
                <tr className="hover:bg-sunken/60">
                  <Td className="tabular text-xs whitespace-nowrap text-ink-2">{dateTime(r.created_at)}</Td>
                  <Td>
                    <span className="font-medium">{r.actor_name ?? (r.actor_id ? r.actor_id.slice(0, 8) : '—')}</span>
                    <div className="text-xs text-ink-3">{humanize(r.actor_role)}</div>
                  </Td>
                  <Td className="font-mono text-xs">{r.action}</Td>
                  <Td className="text-xs text-ink-2">
                    {r.entity_type ?? '—'}
                    {r.entity_id ? <div className="font-mono text-[11px] text-ink-3">{r.entity_id.slice(0, 13)}…</div> : null}
                  </Td>
                  <Td>
                    <StatusBadge status={r.severity} />
                  </Td>
                  <Td className="max-w-[260px] truncate text-xs text-ink-2" >
                    <span title={r.reason ?? undefined}>{r.reason ?? '—'}</span>
                  </Td>
                  <Td>
                    <button
                      type="button"
                      className="rounded-full p-1.5 text-ink-2 hover:bg-sunken"
                      aria-expanded={expanded === r.id}
                      aria-label="Show details"
                      onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                    >
                      <ChevronDown className={`size-4 transition ${expanded === r.id ? 'rotate-180' : ''}`} />
                    </button>
                  </Td>
                </tr>
                {expanded === r.id ? (
                  <tr>
                    <td colSpan={7} className="bg-sunken/50 px-4 py-3">
                      <dl className="grid gap-2 text-xs sm:grid-cols-3">
                        <div>
                          <dt className="micro">Entry #</dt>
                          <dd className="font-mono">{r.id}</dd>
                        </div>
                        <div>
                          <dt className="micro">Entity id</dt>
                          <dd className="font-mono break-all">{r.entity_id ?? '—'}</dd>
                        </div>
                        <div>
                          <dt className="micro">IP address</dt>
                          <dd className="font-mono">{r.ip_address ?? 'not recorded'}</dd>
                        </div>
                      </dl>
                      {r.reason ? <p className="mt-2 text-sm whitespace-pre-wrap">{r.reason}</p> : null}
                      {r.metadata && Object.keys(r.metadata).length ? (
                        <pre className="mt-2 overflow-x-auto rounded-xl bg-surface p-3 font-mono text-[11px]">{JSON.stringify(r.metadata, null, 2)}</pre>
                      ) : null}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </div>
      )}
    </>
  )
}
