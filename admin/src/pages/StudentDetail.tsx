import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'

import {
  Avatar,
  Button,
  Card,
  ErrorState,
  KeyValues,
  Loading,
  PageHeader,
  Pagination,
  ReasonDialog,
  StatusBadge,
  Timeline,
} from '../components/ui'
import { api, mediaUrl, type Paged } from '../lib/api'
import { useAuth } from '../lib/auth'
import { date, dateTime, humanize } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import type { AuditRow, StudentDetail as Detail } from '../lib/types'

type Action = 'verify' | 'reject' | 'suspend' | 'reactivate' | 'block'

const ACTIONS: Record<Action, { title: string; confirm: string; tone: 'primary' | 'danger' | 'accent'; description: string; optional?: boolean; success: string }> = {
  verify: {
    title: 'Verify student',
    confirm: 'Confirm enrollment',
    tone: 'accent',
    optional: true,
    description: 'Confirm that this person is currently enrolled at the university shown. They will be able to buy and sell.',
    success: 'Student verified',
  },
  reject: {
    title: 'Reject verification',
    confirm: 'Reject',
    tone: 'danger',
    description: 'The student is told why and can upload a document and try again.',
    success: 'Verification rejected',
  },
  suspend: {
    title: 'Suspend account',
    confirm: 'Suspend',
    tone: 'danger',
    description: 'A suspended student keeps their history but cannot list, offer or message until reactivated.',
    success: 'Account suspended',
  },
  reactivate: {
    title: 'Reactivate account',
    confirm: 'Reactivate',
    tone: 'primary',
    description: 'Restores the account to its previous verification state.',
    success: 'Account reactivated',
  },
  block: {
    title: 'Block account',
    confirm: 'Block permanently',
    tone: 'danger',
    description: 'Blocking signs the student out everywhere immediately. Use for fraud or serious abuse.',
    success: 'Account blocked',
  },
}

export default function StudentDetail() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const [action, setAction] = useState<Action | null>(null)
  const [activityPage, setActivityPage] = useState(1)
  const run = useAdminAction([['student', id], ['students']])
  const q = useQuery({ queryKey: ['student', id], queryFn: () => api<Detail>(`/admin/students/${id}`) })
  const activity = useQuery({
    queryKey: ['student-activity', id, activityPage],
    queryFn: () => api<Paged<AuditRow>>(`/admin/students/${id}/activity`, { query: { page: activityPage, page_size: 10 } }),
    enabled: can('audit.read'),
    placeholderData: keepPreviousData,
  })

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const s = q.data
  const available: Action[] = []
  if (can('students.verify')) {
    if (s.status === 'pending_verification' || s.status === 'rejected') available.push('verify')
    if (s.status === 'pending_verification') available.push('reject')
  }
  if (can('students.moderate')) {
    if (s.status === 'verified' || s.status === 'pending_verification') available.push('suspend')
    if (s.status === 'suspended' || s.status === 'blocked') available.push('reactivate')
    if (s.status !== 'blocked') available.push('block')
  }
  const cfg = action ? ACTIONS[action] : null

  return (
    <>
      <PageHeader
        title={s.full_name}
        back={{ to: '/students', label: 'Students' }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={s.status} /> {s.email} · {s.university}
          </span>
        }
        actions={available.map((a) => (
          <Button
            key={a}
            size="sm"
            variant={a === 'verify' ? 'accent' : a === 'reactivate' ? 'primary' : a === 'block' || a === 'suspend' || a === 'reject' ? 'secondary' : 'secondary'}
            onClick={() => setAction(a)}
          >
            {humanize(a)}
          </Button>
        ))}
      />
      {s.status_reason ? (
        <p className="mb-6 rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">
          <span className="micro mr-2">Reason on record</span>
          {s.status_reason}
        </p>
      ) : null}
      {s.status === 'pending_verification' && !s.email_verified ? (
        <p className="mb-6 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
          This student hasn't confirmed their university email yet, so they can't be verified.
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Card title="Profile">
            <div className="mb-5 flex items-center gap-4">
              <Avatar name={s.full_name} url={mediaUrl(s.avatar_url)} size={64} />
              <div>
                <p className="font-semibold">{s.full_name}</p>
                <p className="text-sm text-ink-3">Roles: {s.roles.map(humanize).join(', ') || '—'}</p>
              </div>
            </div>
            <KeyValues
              items={[
                ['University email', s.email],
                ['Email verified', s.email_verified ? 'Yes' : 'No'],
                ['Registration number', s.registration_number],
                ['Phone', s.phone],
                ['Department', s.department],
                ['Year · semester', [s.academic_year && `Year ${s.academic_year}`, s.semester && `Semester ${s.semester}`].filter(Boolean).join(' · ') || '—'],
                ['Joined', dateTime(s.created_at)],
                ['Last sign-in', dateTime(s.last_login_at)],
                ['Verified on', dateTime(s.verified_at)],
                ['Rating', s.rating_avg ? `${s.rating_avg.toFixed(1)} / 5` : 'No reviews yet'],
              ]}
            />
          </Card>

          <Card title="Enrollment verification">
            {s.verifications.length === 0 ? (
              <p className="text-sm text-ink-3">No verification records.</p>
            ) : (
              <ul className="divide-y divide-line">
                {s.verifications.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div>
                      <p className="text-sm font-semibold">
                        {humanize(v.kind)} · {humanize(v.method)}
                      </p>
                      <p className="text-xs text-ink-3">
                        Submitted {dateTime(v.created_at)}
                        {v.reviewed_at ? ` · reviewed ${dateTime(v.reviewed_at)}` : ''}
                      </p>
                      {v.notes ? <p className="mt-1 text-sm text-ink-2">{v.notes}</p> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {v.document_url ? (
                        <a
                          href={mediaUrl(v.document_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs font-semibold hover:bg-sunken"
                        >
                          <FileText className="size-3.5" aria-hidden /> View document
                        </a>
                      ) : null}
                      <StatusBadge status={v.status === 'approved' ? 'verified' : v.status} label={humanize(v.status)} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-xs text-ink-3">Document links are signed and expire after one hour. Opening a student profile is recorded in the audit log.</p>
          </Card>

          {can('audit.read') ? (
            <Card title="Activity">
              {activity.isPending ? (
                <Loading />
              ) : activity.isError ? (
                <ErrorState error={activity.error} />
              ) : (
                <>
                  <Timeline
                    items={activity.data.items.map((r) => ({
                      key: String(r.id),
                      title: humanize(r.action),
                      meta: `${dateTime(r.created_at)} · by ${r.actor_role}`,
                      body: r.reason ?? undefined,
                    }))}
                  />
                  <Pagination page={activityPage} pageSize={10} total={activity.data.total} onPage={setActivityPage} />
                </>
              )}
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Marketplace">
            <div className="grid grid-cols-3 gap-3 text-center">
              {[
                ['Listings', s.listing_count],
                ['Bought', s.purchase_count],
                ['Sold', s.sale_count],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-sunken py-3">
                  <p className="text-xl font-semibold">{v}</p>
                  <p className="text-xs text-ink-3">{k}</p>
                </div>
              ))}
            </div>
            {Object.keys(s.listings_by_status).length ? (
              <ul className="mt-4 flex flex-wrap gap-1.5">
                {Object.entries(s.listings_by_status).map(([k, v]) => (
                  <li key={k}>
                    <StatusBadge status={k} label={`${humanize(k)} · ${v}`} />
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="mt-4 text-xs text-ink-3">Reports filed by this student: {s.reports_filed}</p>
          </Card>
          <Card title="Complaints involving this student">
            {s.complaints.length === 0 ? (
              <p className="text-sm text-ink-3">No complaints involve this student.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {s.complaints.map((c) => (
                  <li key={c.id}>
                    <Link to={`/complaints/${c.id}`} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-sm hover:bg-sunken">
                      <span>
                        {humanize(c.category)}
                        <span className="block text-xs text-ink-3">
                          {humanize(c.subject_type)} · {date(c.created_at)}
                        </span>
                      </span>
                      <StatusBadge status={c.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {cfg && action ? (
        <ReasonDialog
          open
          onClose={() => setAction(null)}
          title={cfg.title}
          description={cfg.description}
          confirmLabel={cfg.confirm}
          tone={cfg.tone}
          optional={cfg.optional}
          reasonLabel={action === 'verify' ? 'Note (e.g. how enrollment was checked)' : 'Reason (shown to the student)'}
          onConfirm={(reason) =>
            run(`/admin/students/${id}/${action}`, action === 'verify' ? { note: reason || null } : { reason }, cfg.success)
          }
        />
      ) : null}
    </>
  )
}
