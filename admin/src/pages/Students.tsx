import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { Avatar, EmptyState, ErrorState, Input, Loading, PageHeader, Pagination, StatusBadge, Table, Tabs, Td } from '../components/ui'
import { api, type Paged } from '../lib/api'
import { date, humanize, relative } from '../lib/format'
import { useListParams } from '../lib/hooks'
import type { StudentRow } from '../lib/types'

const TABS = [
  { value: 'pending_verification', label: 'Awaiting verification', status: 'pending_verification' },
  { value: 'verified', label: 'Verified', status: 'verified' },
  { value: 'restricted', label: 'Suspended / blocked', status: 'suspended,blocked' },
  { value: 'rejected', label: 'Rejected', status: 'rejected' },
  { value: 'all', label: 'All', status: undefined },
] as const
type Tab = (typeof TABS)[number]['value']
const PAGE_SIZE = 20

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  useEffect(() => {
    const t = setTimeout(() => draft !== value && onChange(draft.trim()), 350)
    return () => clearTimeout(t)
  }, [draft, value, onChange])
  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input type="search" aria-label={placeholder} placeholder={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} className="pl-9" />
    </div>
  )
}

export default function Students() {
  const { tab, q, page, set } = useListParams<Tab>('pending_verification')
  const navigate = useNavigate()
  const status = TABS.find((t) => t.value === tab)?.status
  const list = useQuery({
    queryKey: ['students', tab, q, page],
    queryFn: () => api<Paged<StudentRow>>('/admin/students', { query: { status, q, page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })

  return (
    <>
      <PageHeader
        title="Students"
        count={list.data?.total}
        description="Only students with a verified university email can register. Enrollment is confirmed here before they can buy or sell."
      />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Student status" value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
        <SearchBox value={q} onChange={(v) => set({ q: v })} placeholder="Name, email or reg. number" />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="Nobody here" body={tab === 'pending_verification' ? 'No students are waiting for verification.' : 'No students match this view.'} />
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table label="Students" head={['Student', 'Registration no.', 'University · department', 'Roles', 'Status', 'Joined']}>
            {list.data.items.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-sunken/60" onClick={() => navigate(`/students/${s.id}`)}>
                <Td>
                  <div className="flex items-center gap-3">
                    <Avatar name={s.full_name} size={34} />
                    <div className="min-w-0">
                      <Link to={`/students/${s.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-ink hover:underline">
                        {s.full_name}
                      </Link>
                      <div className="truncate text-xs text-ink-3">{s.email}</div>
                    </div>
                  </div>
                </Td>
                <Td className="tabular text-ink-2">{s.registration_number ?? '—'}</Td>
                <Td className="text-ink-2">
                  {s.university}
                  <div className="text-xs text-ink-3">
                    {s.department ?? '—'}
                    {s.academic_year ? ` · Year ${s.academic_year}` : ''}
                  </div>
                </Td>
                <Td className="text-ink-2">{s.roles.map(humanize).join(', ') || '—'}</Td>
                <Td>
                  <StatusBadge status={s.status} />
                  {!s.email_verified ? <div className="mt-1 text-xs text-ink-3">Email not verified</div> : null}
                </Td>
                <Td className="text-ink-2">
                  <span title={date(s.created_at)}>{relative(s.created_at)}</span>
                </Td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(p) => set({ page: p })} />
        </div>
      )}
    </>
  )
}
