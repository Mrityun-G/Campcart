import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'

import { EmptyState, ErrorState, Loading, PageHeader, Pagination, StatusBadge, Table, Tabs, Td } from '../components/ui'
import { api, type Paged } from '../lib/api'
import { humanize, money, relative } from '../lib/format'
import { useListParams } from '../lib/hooks'
import type { Transaction } from '../lib/types'
import { Thumb } from './Listings'
import { SearchBox } from './Students'

const TABS = [
  { value: 'live', label: 'In progress', query: { status: 'reserved,awaiting_confirmation,exchange_scheduled,handover_pending' } },
  { value: 'disputed', label: 'Disputed', query: { disputed: true } },
  { value: 'completed', label: 'Completed', query: { status: 'completed' } },
  { value: 'cancelled', label: 'Cancelled', query: { status: 'cancelled' } },
  { value: 'all', label: 'All', query: {} },
] as const
type Tab = (typeof TABS)[number]['value']
const PAGE_SIZE = 20

export default function Transactions() {
  const { tab, q, page, set } = useListParams<Tab>('live')
  const navigate = useNavigate()
  const filter = TABS.find((t) => t.value === tab)?.query ?? {}
  const list = useQuery({
    queryKey: ['transactions', tab, q, page],
    queryFn: () => api<Paged<Transaction>>('/admin/transactions', { query: { ...filter, q, page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <PageHeader
        title="Transactions"
        count={list.data?.total}
        description="Deals are completed only when both the seller (handover) and the buyer (receipt) confirm. Payments happen offline and are not verified by CampCart."
      />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Transaction status" value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
        <SearchBox value={q} onChange={(v) => set({ q: v })} placeholder="Listing title" />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="Nothing here" />
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table label="Transactions" head={['Item', 'Buyer', 'Seller', 'Agreed', 'Confirmations', 'Status', 'Updated']}>
            {list.data.items.map((t) => (
              <tr key={t.id} className="cursor-pointer hover:bg-sunken/60" onClick={() => navigate(`/transactions/${t.id}`)}>
                <Td>
                  <Link to={`/transactions/${t.id}`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-3">
                    <Thumb url={t.product.thumb_url} alt="" />
                    <span className="font-semibold hover:underline">{t.product.title}</span>
                  </Link>
                </Td>
                <Td className="text-ink-2">{t.buyer.full_name}</Td>
                <Td className="text-ink-2">{t.seller.full_name}</Td>
                <Td className="tabular font-semibold">{money(t.agreed_amount)}</Td>
                <Td className="text-xs text-ink-2">
                  Seller {t.seller_confirmed_at ? '✓' : '—'} · Buyer {t.buyer_confirmed_at ? '✓' : '—'}
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={t.status} />
                    {t.dispute_status === 'open' ? <StatusBadge status="disputed" label="Dispute open" /> : null}
                  </div>
                  {t.payment_method ? <div className="mt-1 text-xs text-ink-3">{humanize(t.payment_method)} (offline)</div> : null}
                </Td>
                <Td className="text-ink-2">{relative(t.updated_at)}</Td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(n) => set({ page: n })} />
        </div>
      )}
    </>
  )
}
