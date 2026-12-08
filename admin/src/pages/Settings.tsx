import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { Button, Card, Checkbox, Dialog, ErrorState, errorMessage, Field, Input, Loading, PageHeader, ReasonDialog, StatusBadge, Table, Td, useToast } from '../components/ui'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import type { Category, Setting } from '../lib/types'

/** Same bounds the API enforces (backend/app/routers/admin_config.py SETTING_RULES). */
export const SETTING_RULES: Record<string, { label: string; min: number; max: number; unit: string }> = {
  'offers.expiry_hours': { label: 'Offer expiry', min: 1, max: 336, unit: 'hours' },
  'offers.per_hour': { label: 'Offers per student per hour', min: 1, max: 200, unit: 'offers' },
  'listings.expiry_days': { label: 'Listing lifetime', min: 7, max: 365, unit: 'days' },
  'listings.min_images': { label: 'Minimum photos per listing', min: 1, max: 10, unit: 'photos' },
  'listings.max_images': { label: 'Maximum photos per listing', min: 1, max: 20, unit: 'photos' },
  'listings.max_videos': { label: 'Maximum videos per listing', min: 0, max: 5, unit: 'videos' },
  'media.max_image_mb': { label: 'Maximum photo size', min: 1, max: 20, unit: 'MB' },
  'media.max_video_mb': { label: 'Maximum video size', min: 5, max: 200, unit: 'MB' },
  'messages.per_minute': { label: 'Messages per minute', min: 1, max: 120, unit: 'messages' },
  'messages.per_day': { label: 'Messages per day', min: 10, max: 5000, unit: 'messages' },
  'audit.retention_days': { label: 'Audit log retention', min: 365, max: 3650, unit: 'days' },
}
const PAYMENT_METHODS = [
  { v: 'cash', l: 'Cash in person' },
  { v: 'upi', l: 'UPI (paid directly between students)' },
  { v: 'other_offline', l: 'Other offline method' },
]

export function validateSetting(key: string, raw: string): string | null {
  const rule = SETTING_RULES[key]
  if (!rule) return null
  if (!/^\d+$/.test(raw.trim())) return 'Whole number required'
  const n = Number(raw)
  if (n < rule.min || n > rule.max) return `Between ${rule.min} and ${rule.max}`
  return null
}

function SystemSettings() {
  const run = useAdminAction([['settings']])
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<Setting[]>('/admin/settings') })
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [methods, setMethods] = useState<string[]>([])
  const [confirm, setConfirm] = useState(false)
  const original = useMemo(() => Object.fromEntries((q.data ?? []).map((s) => [s.key, s.value])), [q.data])
  useEffect(() => {
    if (!q.data) return
    setDraft(Object.fromEntries(q.data.filter((s) => SETTING_RULES[s.key]).map((s) => [s.key, String(s.value)])))
    setMethods((original['payments.methods'] as string[]) ?? [])
  }, [q.data, original])

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />

  const errors = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, validateSetting(k, v)]))
  const crossError =
    Number(draft['listings.min_images']) > Number(draft['listings.max_images']) ? 'Minimum photos cannot exceed the maximum' : null
  const changes: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(draft)) if (String(original[k]) !== v && !errors[k]) changes[k] = Number(v)
  const origMethods = ((original['payments.methods'] as string[]) ?? []).slice().sort().join(',')
  if (methods.slice().sort().join(',') !== origMethods) changes['payments.methods'] = methods
  const invalid = Object.values(errors).some(Boolean) || !!crossError || methods.length === 0
  const updated = q.data.reduce<string | null>((latest, s) => (s.updated_at && (!latest || s.updated_at > latest) ? s.updated_at : latest), null)

  return (
    <Card title="Marketplace rules" actions={<span className="text-xs text-ink-3">Last change {dateTime(updated)}</span>}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(SETTING_RULES).map(([key, rule]) => (
          <Field key={key} label={rule.label} htmlFor={key} error={errors[key] ?? undefined} hint={`${rule.min}–${rule.max} ${rule.unit}`}>
            <Input id={key} inputMode="numeric" value={draft[key] ?? ''} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
          </Field>
        ))}
      </div>
      <fieldset className="mt-6">
        <legend className="micro mb-2">Payment methods students can record</legend>
        <div className="flex flex-col gap-2">
          {PAYMENT_METHODS.map((m) => (
            <Checkbox
              key={m.v}
              label={m.l}
              checked={methods.includes(m.v)}
              onChange={(e) => setMethods(e.target.checked ? [...methods, m.v] : methods.filter((x) => x !== m.v))}
            />
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-3">CampCart never processes payments. These are labels for offline settlement that both students confirm.</p>
      </fieldset>
      {crossError ? <p className="mt-4 text-sm text-danger">{crossError}</p> : null}
      {methods.length === 0 ? <p className="mt-4 text-sm text-danger">Keep at least one payment method.</p> : null}
      <div className="mt-6 flex justify-end">
        <Button variant="primary" disabled={invalid || Object.keys(changes).length === 0} onClick={() => setConfirm(true)}>
          Save {Object.keys(changes).length || ''} change{Object.keys(changes).length === 1 ? '' : 's'}
        </Button>
      </div>
      <ReasonDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Save settings"
        confirmLabel="Save"
        tone="accent"
        reasonLabel="Why are you changing this?"
        description={
          <ul className="list-inside list-disc">
            {Object.entries(changes).map(([k, v]) => (
              <li key={k}>
                {SETTING_RULES[k]?.label ?? 'Payment methods'}: {JSON.stringify(original[k])} → <strong>{JSON.stringify(v)}</strong>
              </li>
            ))}
          </ul>
        }
        onConfirm={(reason) => run('/admin/settings', { values: changes, reason }, 'Settings saved', 'PATCH')}
      />
    </Card>
  )
}

function CategoryDialog({ category, onClose }: { category: Category | 'new'; onClose: () => void }) {
  const run = useAdminAction([['categories']])
  const isNew = category === 'new'
  const [form, setForm] = useState(isNew ? { slug: '', name: '', icon: '', sort_order: 100, is_active: true } : { ...category, icon: category.icon ?? '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onClose={onClose} title={isNew ? 'New category' : 'Edit category'}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          const body = { slug: form.slug, name: form.name.trim(), icon: form.icon.trim() || null, sort_order: Number(form.sort_order), is_active: form.is_active }
          try {
            if (isNew) await run('/admin/categories', body, 'Category created')
            else await run(`/admin/categories/${category.id}`, body, 'Category updated', 'PATCH')
            onClose()
          } catch (x) {
            setError(errorMessage(x))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field label="Name" htmlFor="c-name">
          <Input id="c-name" required minLength={2} maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Slug" htmlFor="c-slug" hint="Used in app links; lowercase, digits and dashes">
          <Input id="c-slug" required pattern="[a-z0-9-]{2,48}" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Icon (Feather name)" htmlFor="c-icon" hint="e.g. watch, book, monitor">
            <Input id="c-icon" maxLength={40} value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} />
          </Field>
          <Field label="Sort order" htmlFor="c-sort">
            <Input id="c-sort" type="number" min={0} max={10000} value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} />
          </Field>
        </div>
        <Checkbox label="Visible to students" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
        {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function Categories() {
  const q = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/admin/categories') })
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const toast = useToast()
  useEffect(() => {
    if (q.isError) toast(errorMessage(q.error), 'danger')
  }, [q.isError, q.error, toast])
  return (
    <Card
      title="Categories"
      actions={
        <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>
          Add
        </Button>
      }
    >
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <Table label="Categories" head={['Order', 'Name', 'Slug', 'Icon', 'Status', '']}>
          {q.data.map((c) => (
            <tr key={c.id}>
              <Td className="tabular text-ink-3">{c.sort_order}</Td>
              <Td className="font-semibold">{c.name}</Td>
              <Td className="font-mono text-xs">{c.slug}</Td>
              <Td className="font-mono text-xs text-ink-2">{c.icon ?? '—'}</Td>
              <Td>
                <StatusBadge status={c.is_active ? 'active' : 'inactive'} label={c.is_active ? 'Visible' : 'Hidden'} />
              </Td>
              <Td>
                <Button size="sm" variant="ghost" onClick={() => setEditing(c)}>
                  Edit
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing ? <CategoryDialog category={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  )
}

export default function Settings() {
  return (
    <>
      <PageHeader title="Settings" description="Every change is validated by the server and written to the audit log with your reason." />
      <div className="flex flex-col gap-5">
        <SystemSettings />
        <Categories />
      </div>
    </>
  )
}
