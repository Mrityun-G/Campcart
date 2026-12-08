import { useQuery } from '@tanstack/react-query'
import { FileText, Lock } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'

import { Button, Card, ErrorState, KeyValues, Loading, PageHeader, ReasonDialog, Select, StatusBadge, Timeline } from '../components/ui'
import { api, mediaUrl } from '../lib/api'
import { useAuth } from '../lib/auth'
import { dateTime, humanize, money } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import type { Admin, ComplaintDetail as Detail } from '../lib/types'
import { ConversationViewer, NoteForm } from './Complaints'

type Action = 'request-evidence' | 'action' | 'resolve' | 'dismiss' | 'hide-review'

const RESOLUTIONS = [
  { v: 'upheld', l: 'Upheld — the report was valid' },
  { v: 'not_upheld', l: 'Not upheld' },
  { v: 'insufficient_evidence', l: 'Insufficient evidence' },
  { v: 'duplicate', l: 'Duplicate of another case' },
]

function subjectLink(s: Detail['subject']): string | null {
  switch (s.type) {
    case 'product':
      return `/listings/${s.id}`
    case 'student':
      return `/students/${s.id}`
    case 'transaction':
      return `/transactions/${s.id}`
    default:
      return null
  }
}

export default function ComplaintDetail() {
  const { id = '' } = useParams()
  const { admin, can } = useAuth()
  const run = useAdminAction([['complaint', id], ['complaints']])
  const [action, setAction] = useState<Action | null>(null)
  const [resolution, setResolution] = useState('upheld')
  const [convOpen, setConvOpen] = useState(false)
  const q = useQuery({ queryKey: ['complaint', id], queryFn: () => api<Detail>(`/admin/complaints/${id}`) })
  const admins = useQuery({ queryKey: ['admins'], queryFn: () => api<Admin[]>('/admin/admins'), enabled: can('admins.manage') })

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const c = q.data
  const closed = c.status === 'resolved' || c.status === 'dismissed'
  const link = subjectLink(c.subject)
  const conversationId = (c.subject.conversation_id as string | undefined) ?? null

  const assign = (adminId: string | null) =>
    run(`/admin/complaints/${id}/assign`, { admin_id: adminId }, adminId ? 'Case assigned' : 'Case unassigned')

  const dialogs: Record<Action, { title: string; confirm: string; label: string; description: string; tone: 'primary' | 'danger' | 'accent'; submit: (r: string) => Promise<unknown> }> = {
    'request-evidence': {
      title: 'Request evidence',
      confirm: 'Send request',
      label: 'Message to the reporters',
      description: 'Every student who reported this is notified (in-app and email) and can upload evidence from the app.',
      tone: 'primary',
      submit: (r) => run(`/admin/complaints/${id}/request-evidence`, { message: r }, 'Evidence requested'),
    },
    action: {
      title: 'Record action taken',
      confirm: 'Record',
      label: 'What was done',
      description: 'For example: “Listing suspended and seller warned.” Take the action itself from the listing or student page.',
      tone: 'primary',
      submit: (r) => run(`/admin/complaints/${id}/action`, { action_taken: r }, 'Action recorded'),
    },
    resolve: {
      title: 'Resolve case',
      confirm: 'Resolve',
      label: 'Outcome explanation (sent to reporters)',
      description: 'Closes the case and notifies everyone who reported it.',
      tone: 'accent',
      submit: (r) => run(`/admin/complaints/${id}/resolve`, { resolution, reason: r }, 'Case resolved'),
    },
    dismiss: {
      title: 'Dismiss case',
      confirm: 'Dismiss',
      label: 'Reason (sent to reporters)',
      description: 'Use when the report does not describe a policy violation.',
      tone: 'danger',
      submit: (r) => run(`/admin/complaints/${id}/dismiss`, { reason: r }, 'Case dismissed'),
    },
    'hide-review': {
      title: 'Hide review',
      confirm: 'Hide review',
      label: 'Reason',
      description: 'The review stops counting towards the student’s rating and is hidden from profiles.',
      tone: 'danger',
      submit: (r) => run(`/admin/reviews/${c.subject.id}/hide`, { reason: r }, 'Review hidden'),
    },
  }
  const d = action ? dialogs[action] : null

  return (
    <>
      <PageHeader
        title={humanize(c.category)}
        back={{ to: '/complaints', label: 'Complaints' }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} /> <StatusBadge status={c.severity} label={`${humanize(c.severity)} severity`} />
            {c.report_count} report{c.report_count === 1 ? '' : 's'} · opened {dateTime(c.created_at)}
          </span>
        }
        actions={
          closed ? null : (
            <>
              <Button size="sm" onClick={() => setAction('request-evidence')}>
                Request evidence
              </Button>
              <Button size="sm" onClick={() => setAction('action')}>
                Record action
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAction('dismiss')}>
                Dismiss
              </Button>
              <Button size="sm" variant="accent" onClick={() => setAction('resolve')}>
                Resolve
              </Button>
            </>
          )
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Card title="Subject">
            <p className="micro">{humanize(c.subject.type)}</p>
            {link ? (
              <Link to={link} className="text-lg font-semibold hover:underline">
                {c.subject.title}
              </Link>
            ) : (
              <p className="text-lg font-semibold">{c.subject.title}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2 text-sm text-ink-2">
              {c.subject.status ? <StatusBadge status={String(c.subject.status)} /> : null}
              {typeof c.subject.amount === 'number' ? <span>Agreed {money(c.subject.amount)}</span> : null}
              {c.subject.seller ? <span>Seller: {String(c.subject.seller)}</span> : null}
              {c.subject.buyer ? <span>Buyer: {String(c.subject.buyer)}</span> : null}
              {c.subject.comment ? <span>“{String(c.subject.comment)}”</span> : null}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {conversationId ? (
                <Button size="sm" onClick={() => setConvOpen(true)} icon={<Lock className="size-3.5" />}>
                  Investigate conversation
                </Button>
              ) : null}
              {c.subject.type === 'review' && !c.subject.hidden ? (
                <Button size="sm" onClick={() => setAction('hide-review')}>
                  Hide review
                </Button>
              ) : null}
            </div>
          </Card>

          <Card title={`Reports [${c.reports.length}]`}>
            <Timeline
              items={c.reports.map((r) => ({
                key: r.id,
                title: (
                  <>
                    {humanize(r.reason)} · <Link to={`/students/${r.reporter.id}`} className="hover:underline">{r.reporter.full_name}</Link>
                  </>
                ),
                meta: `${dateTime(r.created_at)} · ${humanize(r.status)}`,
                body: r.description,
              }))}
            />
          </Card>

          <Card title={`Evidence [${c.evidence.length}]`}>
            {c.evidence.length === 0 ? (
              <p className="text-sm text-ink-3">No evidence uploaded yet.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {c.evidence.map((e) => (
                  <li key={e.id} className="flex gap-3 rounded-xl border border-line p-2">
                    <a href={mediaUrl(e.url)} target="_blank" rel="noopener noreferrer" className="shrink-0">
                      {e.mime_type.startsWith('image/') ? (
                        <img src={mediaUrl(e.url)} alt="Evidence" className="size-16 rounded-lg object-cover" />
                      ) : (
                        <span className="flex size-16 items-center justify-center rounded-lg bg-sunken">
                          <FileText className="size-5" aria-label="Document" />
                        </span>
                      )}
                    </a>
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold">From {e.from}</p>
                      <p className="text-ink-3">{dateTime(e.created_at)}</p>
                      {e.note ? <p className="mt-1 text-ink-2">{e.note}</p> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Case">
            <KeyValues
              items={[
                ['Assigned to', c.assigned_admin ?? 'Unassigned'],
                ['Action taken', c.action_taken],
                ['Resolution', c.resolution ? humanize(c.resolution) : null],
                ['Resolution note', c.resolution_reason],
                ['Resolved', dateTime(c.resolved_at)],
              ]}
            />
            {!closed ? (
              <div className="mt-4 flex flex-col gap-2">
                {admins.data ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="micro">Assign to</span>
                    <Select value={c.assigned_admin_id ?? ''} onChange={(e) => void assign(e.target.value || null)}>
                      <option value="">Unassigned</option>
                      {admins.data
                        .filter((a) => a.is_active && a.permissions.includes('complaints.manage'))
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.full_name} ({humanize(a.role)})
                          </option>
                        ))}
                    </Select>
                  </label>
                ) : (
                  <div className="flex gap-2">
                    {c.assigned_admin_id !== admin?.id ? (
                      <Button size="sm" variant="primary" onClick={() => void assign(admin!.id)}>
                        Assign to me
                      </Button>
                    ) : null}
                    {c.assigned_admin_id ? (
                      <Button size="sm" variant="ghost" onClick={() => void assign(null)}>
                        Unassign
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </Card>
          <Card title="Internal notes">
            <Timeline items={c.notes.map((n) => ({ key: n.id, title: n.admin ?? 'Administrator', meta: dateTime(n.created_at), body: n.note }))} />
            <NoteForm complaintId={id} />
          </Card>
        </div>
      </div>

      {d && action ? (
        <ReasonDialog
          open
          onClose={() => setAction(null)}
          title={d.title}
          confirmLabel={d.confirm}
          tone={d.tone}
          reasonLabel={d.label}
          description={d.description}
          onConfirm={d.submit}
        >
          {action === 'resolve' ? (
            <label className="flex flex-col gap-1.5">
              <span className="micro">Resolution</span>
              <Select value={resolution} onChange={(e) => setResolution(e.target.value)}>
                {RESOLUTIONS.map((r) => (
                  <option key={r.v} value={r.v}>
                    {r.l}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
        </ReasonDialog>
      ) : null}
      {convOpen && conversationId ? <ConversationViewer conversationId={conversationId} onClose={() => setConvOpen(false)} /> : null}
    </>
  )
}
