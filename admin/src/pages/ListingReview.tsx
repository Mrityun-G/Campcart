import { useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'

import { Button, Card, Checkbox, ErrorState, KeyValues, Loading, PageHeader, ReasonDialog, StatusBadge, Timeline } from '../components/ui'
import { api, mediaUrl } from '../lib/api'
import { date, dateTime, humanize, money } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import type { ProductReview } from '../lib/types'

type Action = 'approve' | 'reject' | 'request-changes' | 'suspend' | 'reinstate' | 'flag' | 'unflag'

const CHECKLIST = [
  'Photos are real, clear and show the actual item (no stock images)',
  'Title, category and condition match the photos',
  'Price is plausible for the stated condition and age',
  'Defects and missing accessories are disclosed',
  'No prohibited items, contact details or payment links in the text',
]

const DIALOG: Record<Exclude<Action, 'approve'>, { title: string; confirm: string; tone: 'danger' | 'primary'; description: string; success: string }> = {
  reject: {
    title: 'Reject listing',
    confirm: 'Reject',
    tone: 'danger',
    description: 'The seller sees your reason and can edit and resubmit.',
    success: 'Listing rejected',
  },
  'request-changes': {
    title: 'Request changes',
    confirm: 'Send back to seller',
    tone: 'primary',
    description: 'Ask for specific fixes (for example: a photo of the serial number). The seller resubmits for review.',
    success: 'Changes requested',
  },
  suspend: {
    title: 'Suspend listing',
    confirm: 'Suspend',
    tone: 'danger',
    description: 'Removes the listing from the marketplace and closes any open offers on it.',
    success: 'Listing suspended',
  },
  reinstate: { title: 'Reinstate listing', confirm: 'Reinstate', tone: 'primary', description: 'Makes the listing live again.', success: 'Listing reinstated' },
  flag: {
    title: 'Flag listing',
    confirm: 'Flag',
    tone: 'danger',
    description: 'Marks the listing for follow-up without changing its visibility.',
    success: 'Listing flagged',
  },
  unflag: { title: 'Remove flag', confirm: 'Remove flag', tone: 'primary', description: 'Clears the follow-up flag.', success: 'Flag removed' },
}

export default function ListingReview() {
  const { id = '' } = useParams()
  const run = useAdminAction([['product', id], ['products']])
  const [dialog, setDialog] = useState<Exclude<Action, 'approve'> | null>(null)
  const [approveOpen, setApproveOpen] = useState(false)
  const [checked, setChecked] = useState<boolean[]>(CHECKLIST.map(() => false))
  const [active, setActive] = useState(0)
  const q = useQuery({ queryKey: ['product', id], queryFn: () => api<ProductReview>(`/admin/products/${id}`) })

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const p = q.data
  const reviewable = p.status === 'submitted' || p.status === 'under_review'
  const media = p.media
  const current = media[active]
  const sellerOk = p.seller_details.status === 'verified'

  return (
    <>
      <PageHeader
        title={p.title}
        back={{ to: '/listings', label: 'Listings' }}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status} />
            {p.is_flagged ? <StatusBadge status="flagged" /> : null}
            {p.category.name} · submitted {dateTime(p.submitted_at)}
          </span>
        }
        actions={
          <>
            {p.status === 'submitted' ? (
              <Button size="sm" onClick={() => run(`/admin/products/${id}/start-review`, undefined, 'Marked as under review')}>
                Start review
              </Button>
            ) : null}
            {reviewable ? (
              <>
                <Button size="sm" onClick={() => setDialog('request-changes')}>
                  Request changes
                </Button>
                <Button size="sm" onClick={() => setDialog('reject')}>
                  Reject
                </Button>
                <Button size="sm" variant="accent" onClick={() => setApproveOpen(true)} disabled={!sellerOk}>
                  Approve
                </Button>
              </>
            ) : null}
            {['submitted', 'under_review', 'approved', 'expired'].includes(p.status) ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog('suspend')}>
                Suspend
              </Button>
            ) : null}
            {p.status === 'suspended' ? (
              <Button size="sm" variant="primary" onClick={() => setDialog('reinstate')}>
                Reinstate
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setDialog(p.is_flagged ? 'unflag' : 'flag')}>
              {p.is_flagged ? 'Remove flag' : 'Flag'}
            </Button>
          </>
        }
      />
      {!sellerOk ? (
        <p className="mb-6 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
          The seller's account is {humanize(p.seller_details.status).toLowerCase()}, so this listing can't be approved.
        </p>
      ) : null}
      {p.review_note ? (
        <p className="mb-6 rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">
          <span className="micro mr-2">Last review note</span>
          {p.review_note}
        </p>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1fr_400px]">
        <div className="flex flex-col gap-5">
          <Card title={`Photos & videos [${media.length}]`}>
            {current ? (
              <>
                <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl bg-sunken">
                  {current.kind === 'video' ? (
                    <video key={current.id} src={mediaUrl(current.url)} controls preload="metadata" className="max-h-full max-w-full" />
                  ) : (
                    <img src={mediaUrl(current.url)} alt={`${p.title} — ${current.angle ?? 'photo'}`} className="max-h-full max-w-full object-contain" />
                  )}
                </div>
                <ul className="mt-3 flex flex-wrap gap-2" aria-label="Media">
                  {media.map((m, i) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => setActive(i)}
                        aria-label={`Show ${m.kind} ${i + 1}${m.angle ? ` (${m.angle})` : ''}`}
                        aria-pressed={i === active}
                        className={`relative block size-16 overflow-hidden rounded-lg border-2 ${i === active ? 'border-cobalt' : 'border-transparent'}`}
                      >
                        {m.kind === 'video' ? (
                          <span className="flex size-full items-center justify-center bg-ink text-xs font-semibold text-on-ink">VIDEO</span>
                        ) : (
                          <img src={mediaUrl(m.thumb_url ?? m.url)} alt="" className="size-full object-cover" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-ink-3">
                  {current.angle ? `${humanize(current.angle)} · ` : ''}
                  {current.width && current.height ? `${current.width}×${current.height} · ` : ''}
                  {current.size_bytes ? `${(current.size_bytes / 1024).toFixed(0)} KB · ` : ''}
                  location data removed on upload
                </p>
              </>
            ) : (
              <p className="text-sm text-ink-3">No media uploaded.</p>
            )}
          </Card>

          <Card title="Listing details">
            <p className="mb-5 text-sm whitespace-pre-wrap text-ink">{p.description}</p>
            <KeyValues
              items={[
                ['Selling price', <strong key="p">{money(p.selling_price)}</strong>],
                ['Original price', `${money(p.original_price)}${p.discount_pct ? ` (${p.discount_pct}% off)` : ''}`],
                ['Negotiable', p.is_negotiable ? 'Yes' : 'Fixed price'],
                ['Condition', humanize(p.condition)],
                ['Brand · model', [p.brand, p.model].filter(Boolean).join(' · ') || '—'],
                ['Purchased', p.purchase_date ? `${date(p.purchase_date)} (${p.age_months} months ago)` : '—'],
                ['Usage', p.usage_duration],
                ['Reason for selling', p.reason_for_selling],
                ['Known defects', p.known_defects],
                ['Included accessories', p.included_accessories],
                ['Warranty', p.warranty_info],
                ['Exchange location', p.exchange_location],
                ['Contact preference', humanize(p.contact_method)],
                ['Seller declarations', p.ownership_confirmed && p.defects_disclosed ? 'Owns the item · defects disclosed' : 'Incomplete'],
                ['Views', p.view_count],
                ['Expires', dateTime(p.expires_at)],
              ]}
            />
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Seller">
            <Link to={`/students/${p.seller_details.id}`} className="font-semibold hover:underline">
              {p.seller_details.full_name}
            </Link>
            <p className="mb-4 text-sm text-ink-3">{p.seller_details.email}</p>
            <KeyValues
              items={[
                ['Account', <StatusBadge key="s" status={p.seller_details.status} />],
                ['Reg. number', p.seller_details.registration_number],
                ['Department', p.seller_details.department],
                ['Completed deals', p.seller_details.completed_count],
                ['Rating', p.seller_details.rating_avg ? `${p.seller_details.rating_avg.toFixed(1)} / 5` : '—'],
                ['Other flagged listings', p.seller_details.other_flagged_listings],
              ]}
            />
          </Card>

          <Card title="Review history">
            <Timeline
              items={p.approval_history.map((h, i) => ({
                key: String(i),
                title: humanize(h.action),
                meta: `${dateTime(h.created_at)} · ${h.actor_name ?? humanize(h.actor_role)}`,
                body: h.reason ?? undefined,
              }))}
            />
          </Card>

          {p.complaints.length ? (
            <Card title={`Complaints [${p.complaints.length}]`}>
              <ul className="flex flex-col gap-2">
                {p.complaints.map((c) => (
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
        open={approveOpen}
        onClose={() => setApproveOpen(false)}
        title="Approve listing"
        confirmLabel="Approve & publish"
        tone="accent"
        optional
        reasonLabel="Note"
        description={
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-success" aria-hidden />
              Confirm each check. Matching buyers are notified when it goes live.
            </p>
            {CHECKLIST.map((item, i) => (
              <Checkbox
                key={item}
                label={item}
                checked={checked[i]}
                onChange={(e) => setChecked((c) => c.map((v, j) => (j === i ? e.target.checked : v)))}
              />
            ))}
          </div>
        }
        canConfirm={checked.every(Boolean)}
        onConfirm={async (note) => {
          const res = await run(`/admin/products/${id}/approve`, { note: note || null }, 'Listing approved and live')
          setChecked(CHECKLIST.map(() => false))
          return res
        }}
      />

      {dialog ? (
        <ReasonDialog
          open
          onClose={() => setDialog(null)}
          title={DIALOG[dialog].title}
          description={DIALOG[dialog].description}
          confirmLabel={DIALOG[dialog].confirm}
          tone={DIALOG[dialog].tone}
          reasonLabel={dialog === 'flag' || dialog === 'unflag' ? 'Reason (internal)' : 'Reason (shown to the seller)'}
          onConfirm={(reason) => run(`/admin/products/${id}/${dialog}`, { reason }, DIALOG[dialog].success)}
        />
      ) : null}
    </>
  )
}
