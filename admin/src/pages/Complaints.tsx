import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Lock } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'

import {
  Button,
  Checkbox,
  cx,
  Dialog,
  EmptyState,
  ErrorState,
  errorMessage,
  Field,
  Loading,
  PageHeader,
  Pagination,
  ReasonDialog,
  StatusBadge,
  Table,
  Tabs,
  Td,
  Textarea,
} from '../components/ui'
import { api, mediaUrl, type Paged } from '../lib/api'
import { dateTime, humanize, relative } from '../lib/format'
import { useAdminAction, useListParams } from '../lib/hooks'
import type { ComplaintRow, ConversationInvestigation } from '../lib/types'

const TABS = [
  { value: 'active', label: 'Needs action', status: 'open,investigating,awaiting_evidence,action_taken' },
  { value: 'open', label: 'New', status: 'open' },
  { value: 'awaiting_evidence', label: 'Awaiting evidence', status: 'awaiting_evidence' },
  { value: 'closed', label: 'Resolved / dismissed', status: 'resolved,dismissed' },
  { value: 'all', label: 'All', status: undefined },
] as const
type Tab = (typeof TABS)[number]['value']
const PAGE_SIZE = 20

/**
 * Private chats are opened ONLY as part of a complaint or dispute, with a written reason.
 * The API refuses otherwise and records every access in the audit log.
 */
export function ConversationViewer({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [lockOpen, setLockOpen] = useState(false)
  const run = useAdminAction([['conversation', conversationId]])
  const q = useQuery({
    queryKey: ['conversation', conversationId, submitted],
    queryFn: () => api<ConversationInvestigation>(`/admin/conversations/${conversationId}/messages`, { query: { reason: submitted! } }),
    enabled: !!submitted,
    retry: false,
  })
  return (
    <Dialog open onClose={onClose} title="Investigate conversation" wide>
      {!submitted ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (reason.trim().length >= 5) setSubmitted(reason.trim())
          }}
          className="flex flex-col gap-4"
        >
          <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            Student messages are private. Opening this chat is permanently recorded with your name and the reason below.
          </p>
          <Field label="Reason for access" htmlFor="conv-reason" hint="At least 5 characters, e.g. the complaint you are investigating.">
            <Textarea id="conv-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} required />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={reason.trim().length < 5}>
              Open conversation
            </Button>
          </div>
        </form>
      ) : q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              <strong>{q.data.conversation.buyer}</strong> (buyer) and <strong>{q.data.conversation.seller}</strong> (seller)
            </span>
            {q.data.conversation.is_locked ? (
              <StatusBadge status="suspended" label="Locked" />
            ) : (
              <Button size="sm" onClick={() => setLockOpen(true)} icon={<Lock className="size-3.5" />}>
                Lock conversation
              </Button>
            )}
          </div>
          <ol className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto rounded-2xl bg-sunken p-4">
            {q.data.messages.length === 0 ? <li className="text-sm text-ink-3">No messages.</li> : null}
            {q.data.messages.map((m) => (
              <li key={m.id} className={cx('flex max-w-[80%] flex-col', m.sender === 'seller' ? 'self-end items-end' : 'items-start')}>
                <span className="micro mb-0.5">
                  {m.sender} · {dateTime(m.created_at)}
                </span>
                <div className={cx('rounded-2xl px-3.5 py-2 text-sm', m.sender === 'seller' ? 'bg-ink text-on-ink' : 'bg-surface text-ink')}>
                  {m.deleted ? <em className="opacity-70">Message deleted by sender</em> : m.body}
                  {m.image_url ? <img src={mediaUrl(m.image_url)} alt="Shared in chat" className="mt-2 max-h-48 rounded-lg" /> : null}
                </div>
                {m.flags.map((f) => (
                  <span key={f} className="mt-1 text-xs text-danger">
                    ⚑ {f}
                  </span>
                ))}
              </li>
            ))}
          </ol>
        </div>
      )}
      <ReasonDialog
        open={lockOpen}
        onClose={() => setLockOpen(false)}
        title="Lock conversation"
        confirmLabel="Lock"
        tone="danger"
        description="Neither student will be able to send new messages in this chat."
        onConfirm={async (r) => {
          await run(`/admin/conversations/${conversationId}/lock`, { reason: r }, 'Conversation locked')
          await q.refetch()
        }}
      />
    </Dialog>
  )
}

export default function Complaints() {
  const { tab, page, params, set } = useListParams<Tab>('active')
  const navigate = useNavigate()
  const mine = params.get('mine') === '1'
  const severity = params.get('severity') ?? ''
  const status = TABS.find((t) => t.value === tab)?.status
  const list = useQuery({
    queryKey: ['complaints', tab, mine, severity, page],
    queryFn: () => api<Paged<ComplaintRow>>('/admin/complaints', { query: { status, mine: mine || undefined, severity, page, page_size: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  })
  return (
    <>
      <PageHeader title="Complaints" count={list.data?.total} description="Reports from students are grouped into one case per subject. Most severe first, then oldest." />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Complaint status" value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <span className="micro">Severity</span>
            <select
              value={severity}
              onChange={(e) => set({ severity: e.target.value })}
              className="h-9 rounded-full border border-line bg-surface px-3 text-sm"
            >
              <option value="">Any</option>
              <option value="critical,high">High & critical</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <Checkbox label="Assigned to me" checked={mine} onChange={(e) => set({ mine: e.target.checked ? '1' : null })} />
        </div>
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No complaints" body="Nothing matches this view." />
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table label="Complaints" head={['Case', 'Subject', 'Reports', 'Severity', 'Status', 'Assignee', 'Opened']}>
            {list.data.items.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-sunken/60" onClick={() => navigate(`/complaints/${c.id}`)}>
                <Td>
                  <Link to={`/complaints/${c.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold hover:underline">
                    {humanize(c.category)}
                  </Link>
                </Td>
                <Td className="text-ink-2">{humanize(c.subject_type)}</Td>
                <Td className="tabular">{c.report_count}</Td>
                <Td>
                  <StatusBadge status={c.severity} />
                </Td>
                <Td>
                  <StatusBadge status={c.status} />
                </Td>
                <Td className="text-ink-2">{c.assigned_admin ?? 'Unassigned'}</Td>
                <Td className="text-ink-2">{relative(c.created_at)}</Td>
              </tr>
            ))}
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(n) => set({ page: n })} />
        </div>
      )}
    </>
  )
}

export function NoteForm({ complaintId }: { complaintId: string }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = useAdminAction([['complaint', complaintId], ['complaints']])
  return (
    <form
      className="mt-4 flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        try {
          await run(`/admin/complaints/${complaintId}/notes`, { note: note.trim() }, 'Note added')
          setNote('')
        } catch (err) {
          setError(errorMessage(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <label htmlFor="note" className="micro">
        Internal note (admins only)
      </label>
      <Textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      <div className="flex justify-end">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!note.trim()}>
          Add note
        </Button>
      </div>
    </form>
  )
}
