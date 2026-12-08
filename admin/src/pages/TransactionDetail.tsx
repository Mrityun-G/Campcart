import { useQuery } from '@tanstack/react-query'
import { Check, FileText, Lock } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'

import { Button, Card, Checkbox, cx, ErrorState, KeyValues, Loading, PageHeader, ReasonDialog, StatusBadge, Timeline } from '../components/ui'
import { api, mediaUrl } from '../lib/api'
import { useAuth } from '../lib/auth'
import { dateTime, humanize, money } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import type { TransactionDetail as Detail } from '../lib/types'
import { ConversationViewer } from './Complaints'

const STEPS = [
  { key: 'reserved', label: 'Offer accepted' },
  { key: 'awaiting_confirmation', label: 'Exchange proposed' },
  { key: 'exchange_scheduled', label: 'Exchange agreed' },
  { key: 'handover_pending', label: 'One side confirmed' },
  { key: 'completed', label: 'Both confirmed' },
]

function Stepper({ status, before }: { status: string; before?: string | null }) {
  const effective = status === 'disputed' ? (before ?? 'reserved') : status
  const idx = STEPS.findIndex((s) => s.key === effective)
  return (
    <ol className="grid grid-cols-5 gap-2" aria-label="Deal progress">
      {STEPS.map((s, i) => {
        const done = status === 'completed' || (idx >= 0 && i < idx)
        const current = i === idx && status !== 'completed'
        return (
          <li key={s.key} className="flex flex-col gap-2">
            <span className={cx('h-1.5 rounded-full', done ? 'bg-cobalt' : current ? 'bg-ink' : 'bg-sunken')} aria-hidden />
            <span className={cx('text-xs', done || current ? 'font-semibold text-ink' : 'text-ink-3')}>
              {done ? <Check className="mr-0.5 inline size-3" aria-hidden /> : null}
              {s.label}
              {current ? <span className="sr-only"> (current step)</span> : null}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export default function TransactionDetail() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const run = useAdminAction([['transaction', id], ['transactions']])
  const [resolveOpen, setResolveOpen] = useState(false)
  const [outcome, setOutcome] = useState<'resume' | 'cancel' | 'close_dispute'>('resume')
  const [relist, setRelist] = useState(true)
  const [convOpen, setConvOpen] = useState(false)
  const q = useQuery({ queryKey: ['transaction', id], queryFn: () => api<Detail>(`/admin/transactions/${id}`) })

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const t = q.data
  const disputeOpen = t.dispute_status === 'open'
  const completed = t.status === 'completed'
  const before = (t.events.findLast((e) => e.event_type === 'disputed' || e.to_status === 'disputed')?.from_status as string | undefined) ?? null

  return (
    <>
      <PageHeader
        title={t.product.title}
        back={{ to: '/transactions', label: 'Transactions' }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={t.status} />
            {disputeOpen ? <StatusBadge status="disputed" label="Dispute open" /> : null}
            Agreed {money(t.agreed_amount)} · started {dateTime(t.created_at)}
          </span>
        }
        actions={
          <>
            {t.can_view_conversation && t.conversation_id && can('complaints.manage') ? (
              <Button size="sm" onClick={() => setConvOpen(true)} icon={<Lock className="size-3.5" />}>
                Investigate chat
              </Button>
            ) : null}
            {disputeOpen && can('transactions.resolve') ? (
              <Button
                size="sm"
                variant="accent"
                onClick={() => {
                  setOutcome(completed ? 'close_dispute' : 'resume')
                  setResolveOpen(true)
                }}
              >
                Resolve dispute
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-5">
          <Card title="Progress">
            {t.status === 'cancelled' ? (
              <p className="text-sm text-ink-2">
                Cancelled {dateTime(t.cancelled_at)} — {t.cancellation_reason}
              </p>
            ) : (
              <Stepper status={t.status} before={before} />
            )}
            <div className="mt-6">
              <KeyValues
                items={[
                  ['Exchange place', t.exchange.location],
                  ['Exchange time', dateTime(t.exchange.time)],
                  ['Exchange agreed', dateTime(t.exchange.confirmed_at)],
                  ['Payment method', t.payment_method ? `${humanize(t.payment_method)} (offline)` : '—'],
                  ['Seller confirmed handover', dateTime(t.seller_confirmed_at)],
                  ['Buyer confirmed receipt', dateTime(t.buyer_confirmed_at)],
                  ['Completed', dateTime(t.completed_at)],
                  ['Dispute', humanize(t.dispute_status)],
                ]}
              />
            </div>
          </Card>

          <Card title="Event log">
            <Timeline
              items={t.events.map((e) => ({
                key: e.id,
                title: humanize(e.event_type),
                meta: `${dateTime(e.created_at)} · ${humanize(e.actor_role)}${e.from_status && e.to_status && e.from_status !== e.to_status ? ` · ${humanize(e.from_status)} → ${humanize(e.to_status)}` : ''}`,
                body: e.note ?? undefined,
              }))}
            />
          </Card>

          <Card title="Negotiation">
            <Timeline
              items={t.negotiation.map((h, i) => ({
                key: String(i),
                title: `${humanize(h.actor_role)} ${h.action}${h.amount ? ` · ${money(h.amount)}` : ''}`,
                meta: dateTime(h.created_at),
                body: h.note ?? undefined,
              }))}
            />
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Parties">
            <div className="flex flex-col gap-4 text-sm">
              {(['buyer', 'seller'] as const).map((role) => (
                <div key={role}>
                  <p className="micro">{role}</p>
                  <Link to={`/students/${t[role].id}`} className="font-semibold hover:underline">
                    {t[role].full_name}
                  </Link>
                  <p className="text-ink-3">{role === 'buyer' ? t.buyer_email : t.seller_email}</p>
                </div>
              ))}
            </div>
          </Card>

          <Card title="Payment record">
            {t.payments.length === 0 ? (
              <p className="text-sm text-ink-3">Recorded when both parties confirm.</p>
            ) : (
              t.payments.map((p) => (
                <div key={p.id} className="text-sm">
                  <p className="font-semibold">
                    {money(p.amount)} · {humanize(p.method)}
                  </p>
                  <p className="text-ink-3">
                    {humanize(p.status)} — buyer {dateTime(p.buyer_confirmed_at)}, seller {dateTime(p.seller_confirmed_at)}
                  </p>
                  {p.note ? <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-xs text-warning">{p.note}</p> : null}
                </div>
              ))
            )}
          </Card>

          <Card title={`Evidence [${t.evidence.length}]`}>
            {t.evidence.length === 0 ? (
              <p className="text-sm text-ink-3">No evidence uploaded.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {t.evidence.map((e) => (
                  <li key={e.id} className="flex gap-3">
                    {e.mime_type.startsWith('image/') && e.url ? (
                      <a href={mediaUrl(e.url)} target="_blank" rel="noopener noreferrer">
                        <img src={mediaUrl(e.url)} alt="Evidence" className="size-16 rounded-lg border border-line object-cover" />
                      </a>
                    ) : (
                      <a href={mediaUrl(e.url)} target="_blank" rel="noopener noreferrer" className="flex size-16 items-center justify-center rounded-lg bg-sunken">
                        <FileText className="size-5" aria-label="Document" />
                      </a>
                    )}
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold text-ink">From {e.uploaded_by}</p>
                      <p className="text-ink-3">{dateTime(e.created_at)}</p>
                      {e.note ? <p className="mt-1 text-ink-2">{e.note}</p> : null}
                      <p className="mt-1 truncate font-mono text-[10px] text-ink-3" title={e.sha256}>
                        sha256 {e.sha256.slice(0, 16)}…
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {t.complaints.length ? (
            <Card title="Linked complaints">
              <ul className="flex flex-col gap-2">
                {t.complaints.map((c) => (
                  <li key={c.id}>
                    <Link to={`/complaints/${c.id}`} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-sm hover:bg-sunken">
                      {humanize(c.category)} <StatusBadge status={c.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>

      <ReasonDialog
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title="Resolve dispute"
        confirmLabel="Resolve"
        tone="accent"
        reasonLabel="Findings (sent to both students)"
        description="Administrators can end a dispute but never change the agreed amount or mark a payment as received."
        onConfirm={(reason) => run(`/admin/transactions/${id}/resolve-dispute`, { outcome, relist, reason }, 'Dispute resolved')}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="micro mb-1">Outcome</legend>
          {(completed
            ? [{ v: 'close_dispute', l: 'Close the dispute (deal stays completed)' }]
            : [
                { v: 'resume', l: 'Resume the deal where it stopped' },
                { v: 'cancel', l: 'Cancel the deal' },
              ]
          ).map((o) => (
            <label key={o.v} className="flex items-center gap-2.5 text-sm">
              <input type="radio" name="outcome" value={o.v} checked={outcome === o.v} onChange={() => setOutcome(o.v as typeof outcome)} className="accent-[var(--cc-cobalt)]" />
              {o.l}
            </label>
          ))}
          {outcome === 'cancel' ? (
            <div className="mt-2">
              <Checkbox label="Put the item back on the marketplace (otherwise it is suspended)" checked={relist} onChange={(e) => setRelist(e.target.checked)} />
            </div>
          ) : null}
        </fieldset>
      </ReasonDialog>

      {convOpen && t.conversation_id ? <ConversationViewer conversationId={t.conversation_id} onClose={() => setConvOpen(false)} /> : null}
    </>
  )
}
