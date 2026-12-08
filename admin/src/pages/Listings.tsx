import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Film, ImageOff } from 'lucide-react'
import { Link } from 'react-router'

import { EmptyState, ErrorState, Loading, PageHeader, Pagination, StatusBadge, Table, Tabs, Td } from '../components/ui'
import { api, mediaUrl, type Paged } from '../lib/api'
import { humanize, money, relative } from '../lib/format'
import { useListParams } from '../lib/hooks'
import type { AdminProductRow } from '../lib/types'
import { SearchBox } from './Students'

const TABS = [
  { value: 'queue', label: 'Review queue', query: { status: 'submitted,under_review' } },
  { value: 'live', label: 'Live', query: { status: 'approved' } },
  { value: 'flagged', label: 'Flagged', query: { flagged: true } },
  { value: 'returned', label: 'Rejected / changes', query: { status: 'rejected,changes_requested' } },
  { value: 'suspended', label: 'Suspended', query: { status: 'suspended' } },
  { value: 'closed', label: 'Reserved / sold', query: { status: 'reserved,sold' } },
  { value: 'all', label: 'All', query: {} },
] as const
type Tab = (typeof TABS)[number]['value']
const PAGE_SIZE = 20

export function Thumb({ url, alt }: { url: string | null; alt: string }) {
  return url ? (
    <img src={mediaUrl(url)} alt={alt} className="size-14 shrink-0 rounded-xl border border-line object-cover" loading="lazy" />
  ) : (
    <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-sunken text-ink-3">
      <ImageOff className="size-5" aria-label="No photo" />
    </span>
  )
}

export default function Listings() {
  const { tab, q, page, set } = useListParams<Tab>('queue')
  const filter = TABS.find((t) => t.value === tab)?.query ?? {}
  const list = useQuery({
    queryKey: ['products', tab, q, page],
    queryFn: () => api<Paged<AdminProductRow>>('/admin/products', { query: { ...filter, q, page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
    refetchInterval: tab === 'queue' ? 30_000 : false,
  })

  return (
    <>
      <PageHeader
        title="Listings"
        count={list.data?.total}
        description="No listing is visible to buyers until an administrator approves it. The queue is oldest first."
      />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Listing status" value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
        <SearchBox value={q} onChange={(v) => set({ q: v })} placeholder="Title or brand" />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title={tab === 'queue' ? 'Queue is clear' : 'No listings'} body={tab === 'queue' ? 'Every submitted listing has been reviewed.' : undefined} />
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table label="Listings" head={['Listing', 'Seller', 'Price', 'Media', 'Status', tab === 'queue' ? 'Waiting' : 'Updated']}>
            {list.data.items.map((p) => (
              <tr key={p.id} className="hover:bg-sunken/60">
                <Td>
                  <Link to={`/listings/${p.id}`} className="flex items-center gap-3">
                    <Thumb url={p.thumb_url} alt="" />
                    <span className="min-w-0">
                      <span className="block font-semibold text-ink hover:underline">{p.title}</span>
                      <span className="text-xs text-ink-3">
                        {p.category.name} · {humanize(p.condition)}
                      </span>
                    </span>
                  </Link>
                </Td>
                <Td className="text-ink-2">
                  {p.seller.full_name}
                  <div className="text-xs text-ink-3">{p.seller_email}</div>
                </Td>
                <Td className="tabular">
                  <span className="font-semibold">{money(p.selling_price)}</span>
                  {p.original_price ? <div className="text-xs text-ink-3">MRP {money(p.original_price)}</div> : null}
                </Td>
                <Td className="text-ink-2">
                  {p.media_count - p.video_count} photos
                  {p.video_count ? (
                    <span className="ml-1 inline-flex items-center gap-1 text-xs">
                      <Film className="size-3.5" aria-hidden />
                      {p.video_count}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={p.status} />
                    {p.is_flagged ? <StatusBadge status="flagged" /> : null}
                  </div>
                </Td>
                <Td className="text-ink-2">{relative(tab === 'queue' ? p.submitted_at : p.listed_at)}</Td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(n) => set({ page: n })} />
        </div>
      )}
    </>
  )
}
