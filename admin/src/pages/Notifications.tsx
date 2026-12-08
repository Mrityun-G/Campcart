import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import { Button, cx, EmptyState, ErrorState, Loading, PageHeader, Pagination } from '../components/ui'
import { api, type Paged } from '../lib/api'
import { dateTime, relative } from '../lib/format'
import type { AdminNotification } from '../lib/types'

const PAGE_SIZE = 25

function target(n: AdminNotification): string | null {
  if (!n.entity_id) return null
  switch (n.entity_type) {
    case 'product':
      return `/listings/${n.entity_id}`
    case 'student':
      return `/students/${n.entity_id}`
    case 'transaction':
      return `/transactions/${n.entity_id}`
    case 'complaint':
      return `/complaints/${n.entity_id}`
    default:
      return null
  }
}

export default function Notifications() {
  const [page, setPage] = useState(1)
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['admin-notifications', page],
    queryFn: () => api<Paged<AdminNotification> & { unread: number }>('/admin/notifications', { query: { page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <PageHeader
        title="Notifications"
        count={q.data?.unread}
        description="Alerts for administrators: new reports, disputes, security events such as account lockouts."
        actions={
          <Button
            variant="primary"
            disabled={!q.data?.unread}
            onClick={async () => {
              await api('/admin/notifications/read-all', { method: 'POST' })
              await qc.invalidateQueries({ queryKey: ['admin-notifications'] })
            }}
          >
            Mark all as read
          </Button>
        }
      />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState title="All quiet" body="No administrator notifications yet." />
      ) : (
        <>
          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {q.data.items.map((n) => {
              const to = target(n)
              const body = (
                <div className="flex gap-3 px-5 py-4">
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-cobalt')} aria-label={n.read ? undefined : 'Unread'} />
                  <div className="min-w-0 flex-1">
                    <p className={cx('text-sm', n.read ? 'text-ink-2' : 'font-semibold text-ink')}>{n.title}</p>
                    <p className="text-sm text-ink-2">{n.body}</p>
                  </div>
                  <time className="shrink-0 text-xs text-ink-3" dateTime={n.created_at} title={dateTime(n.created_at)}>
                    {relative(n.created_at)}
                  </time>
                </div>
              )
              return <li key={n.id}>{to ? <Link to={to} className="block hover:bg-sunken/60">{body}</Link> : body}</li>
            })}
          </ul>
          <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </>
  )
}
