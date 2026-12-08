import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import { Dialog, EmptyState, ErrorState, KeyValues, Loading, PageHeader, Pagination, StatusBadge, Table, Tabs, Td, Timeline } from '../components/ui'
import { api, type Paged } from '../lib/api'
import { dateTime, humanize, money, relative } from '../lib/format'
import { useListParams } from '../lib/hooks'
import type { Offer } from '../lib/types'
import { Thumb } from './Listings'
import { SearchBox } from './Students'

const TABS = [
  { value: 'open', label: 'Open', status: 'pending,countered' },
  { value: 'accepted', label: 'Accepted', status: 'accepted,completed' },
  { value: 'closed', label: 'Rejected / withdrawn / expired', status: 'rejected,withdrawn,expired' },
  { value: 'all', label: 'All', status: undefined },
] as const
type Tab = (typeof TABS)[number]['value']
const PAGE_SIZE = 20

function OfferDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['offer', id], queryFn: () => api<Offer>(`/admin/offers/${id}`) })
  return (
    <Dialog open onClose={onClose} title="Negotiation" wide>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-3">
            <Thumb url={q.data.product.thumb_url} alt="" />
            <div>
              <p className="font-semibold">{q.data.product.title}</p>
              <p className="text-sm text-ink-3">Asking {money(q.data.asking_price)}</p>
            </div>
            <div className="ml-auto">
              <StatusBadge status={q.data.status} />
            </div>
          </div>
          <KeyValues
            items={[
              ['Buyer', q.data.buyer.full_name],
              ['Seller', q.data.seller.full_name],
              ['Current amount', money(q.data.current_amount)],
              ['Agreed amount', money(q.data.agreed_amount)],
              ['Round', `${q.data.round} of 20`],
              ['Waiting on', q.data.awaiting ? humanize(q.data.awaiting) : '—'],
              ['Expires', dateTime(q.data.expires_at)],
              ['Closed because', q.data.closed_reason],
            ]}
          />
          <div>
            <p className="micro mb-3">Every step</p>
            <Timeline
              items={(q.data.history ?? []).map((h) => ({
                key: h.id,
                title: `${humanize(h.actor_role)} ${h.action}${h.amount ? ` · ${money(h.amount)}` : ''}`,
                meta: dateTime(h.created_at),
                body: h.note ?? undefined,
              }))}
            />
          </div>
          {q.data.transaction_id ? (
            <Link to={`/transactions/${q.data.transaction_id}`} className="text-sm font-semibold text-cobalt-ink underline underline-offset-4">
              Open the transaction →
            </Link>
          ) : null}
        </div>
      )}
    </Dialog>
  )
}

export default function Offers() {
  const { tab, q, page, set } = useListParams<Tab>('open')
  const [open, setOpen] = useState<string | null>(null)
  const status = TABS.find((t) => t.value === tab)?.status
  const list = useQuery({
    queryKey: ['offers', tab, q, page],
    queryFn: () => api<Paged<Offer>>('/admin/offers', { query: { status, q, page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <PageHeader title="Offers" count={list.data?.total} description="Read-only view of negotiations between students. Amounts are never edited by administrators." />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Offer status" value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
        <SearchBox value={q} onChange={(v) => set({ q: v })} placeholder="Listing title" />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No offers" />
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table label="Offers" head={['Listing', 'Buyer → seller', 'Asking', 'Current', 'Round', 'Status', 'Updated']}>
            {list.data.items.map((o) => (
              <tr key={o.id} className="cursor-pointer hover:bg-sunken/60" onClick={() => setOpen(o.id)}>
                <Td>
                  <button type="button" className="flex items-center gap-3 text-left" onClick={() => setOpen(o.id)}>
                    <Thumb url={o.product.thumb_url} alt="" />
                    <span className="font-semibold hover:underline">{o.product.title}</span>
                  </button>
                </Td>
                <Td className="text-ink-2">
                  {o.buyer.full_name} → {o.seller.full_name}
                </Td>
                <Td className="tabular">{money(o.asking_price)}</Td>
                <Td className="tabular font-semibold">{money(o.current_amount)}</Td>
                <Td className="tabular">{o.round}</Td>
                <Td>
                  <StatusBadge status={o.status} />
                  {o.awaiting ? <div className="mt-1 text-xs text-ink-3">Waiting on {o.awaiting}</div> : null}
                </Td>
                <Td className="text-ink-2">{relative(o.updated_at)}</Td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(n) => set({ page: n })} />
        </div>
      )}
      {open ? <OfferDetail id={open} onClose={() => setOpen(null)} /> : null}
    </>
  )
}
