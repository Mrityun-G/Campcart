import { useQuery } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Button, Card, Checkbox, Dialog, EmptyState, ErrorState, errorMessage, Field, Input, Loading, PageHeader, StatusBadge, Textarea, useToast } from '../components/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { count } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import type { University } from '../lib/types'

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
}

function CreateUniversity({ open, onClose }: { open: boolean; onClose: () => void }) {
  const run = useAdminAction([['universities']])
  const [form, setForm] = useState({ name: '', short_name: '', slug: '', domains: '', departments: '', requires_admin_verification: true, instructions: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await run(
        '/admin/universities',
        {
          name: form.name.trim(),
          short_name: form.short_name.trim() || null,
          slug: form.slug || slugify(form.name),
          domains: form.domains.split(/[\s,]+/).map((d) => d.trim().replace(/^@/, '')).filter(Boolean),
          departments: form.departments.split('\n').map((d) => d.trim()).filter(Boolean),
          requires_admin_verification: form.requires_admin_verification,
          verification_instructions: form.instructions.trim() || null,
        },
        'University created',
      )
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Add university" wide>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="u-name">
          <Input id="u-name" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: slugify(e.target.value) })} />
        </Field>
        <Field label="Short name" htmlFor="u-short">
          <Input id="u-short" maxLength={40} value={form.short_name} onChange={(e) => setForm({ ...form, short_name: e.target.value })} />
        </Field>
        <Field label="Slug" htmlFor="u-slug" hint="Lowercase letters, digits and dashes">
          <Input id="u-slug" required pattern="[a-z0-9-]{2,64}" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
        </Field>
        <Field label="Student email domains" htmlFor="u-domains" hint="Comma separated, e.g. abc.edu, students.abc.edu. Public providers like gmail.com are refused.">
          <Input id="u-domains" required value={form.domains} onChange={(e) => setForm({ ...form, domains: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Departments" htmlFor="u-depts" hint="One per line">
            <Textarea id="u-depts" rows={4} value={form.departments} onChange={(e) => setForm({ ...form, departments: e.target.value })} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Verification instructions shown to students" htmlFor="u-instr">
            <Textarea id="u-instr" rows={2} maxLength={1000} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Checkbox
            label="Require an administrator to confirm enrollment (recommended). If off, a verified university email is enough."
            checked={form.requires_admin_verification}
            onChange={(e) => setForm({ ...form, requires_admin_verification: e.target.checked })}
          />
        </div>
        {error ? <p className="text-sm text-danger sm:col-span-2" role="alert">{error}</p> : null}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Create university
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function InlineAdd({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (v: string) => Promise<unknown> }) {
  const [v, setV] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="mt-3 flex flex-col gap-1"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!v.trim()) return
        setBusy(true)
        setErr(null)
        try {
          await onAdd(v.trim())
          setV('')
        } catch (x) {
          setErr(errorMessage(x))
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="flex gap-2">
        <Input aria-label={label} placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} />
        <Button type="submit" size="sm" loading={busy} icon={<Plus className="size-3.5" />} className="h-10">
          Add
        </Button>
      </div>
      {err ? <p className="text-xs text-danger">{err}</p> : null}
    </form>
  )
}

function UniversityCard({ u, canManage }: { u: University; canManage: boolean }) {
  const run = useAdminAction([['universities']])
  const toast = useToast()
  const total = Object.values(u.student_counts).reduce((a, b) => a + b, 0)
  const patch = async (body: Partial<University>, msg: string) => {
    try {
      await run(`/admin/universities/${u.id}`, body, msg, 'PATCH')
    } catch (e) {
      toast(errorMessage(e), 'danger')
    }
  }
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {u.name} {u.short_name ? <span className="text-ink-3">({u.short_name})</span> : null}
          <StatusBadge status={u.is_active ? 'active' : 'inactive'} label={u.is_active ? 'Active' : 'Inactive'} />
        </span>
      }
      actions={
        canManage ? (
          <Button size="sm" variant="ghost" onClick={() => patch({ is_active: !u.is_active }, u.is_active ? 'University deactivated' : 'University activated')}>
            {u.is_active ? 'Deactivate' : 'Activate'}
          </Button>
        ) : null
      }
    >
      <div className="grid gap-6 md:grid-cols-3">
        <div>
          <p className="micro mb-2">Students [{count(total)}]</p>
          <ul className="flex flex-wrap gap-1.5">
            {Object.entries(u.student_counts).map(([k, v]) => (
              <li key={k}>
                <StatusBadge status={k} label={`${k.replace(/_/g, ' ')} · ${v}`} />
              </li>
            ))}
            {total === 0 ? <li className="text-sm text-ink-3">None yet</li> : null}
          </ul>
          {canManage ? (
            <div className="mt-4 flex flex-col gap-2">
              <Checkbox
                label="Admin confirms enrollment"
                checked={u.requires_admin_verification}
                onChange={(e) => patch({ requires_admin_verification: e.target.checked }, 'Verification rule updated')}
              />
              <Checkbox
                label="Registration number required"
                checked={u.requires_registration_number}
                onChange={(e) => patch({ requires_registration_number: e.target.checked }, 'Registration rule updated')}
              />
            </div>
          ) : null}
        </div>
        <div>
          <p className="micro mb-2">Email domains</p>
          <ul className="flex flex-col gap-1.5">
            {u.domains.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 text-sm">
                <span className={d.is_active ? 'font-mono' : 'font-mono text-ink-3 line-through'}>@{d.domain}</span>
                {canManage && d.is_active ? (
                  <button
                    type="button"
                    className="rounded-full p-1 text-ink-3 hover:bg-sunken hover:text-danger"
                    aria-label={`Deactivate ${d.domain}`}
                    onClick={() =>
                      run(`/admin/universities/${u.id}/domains/${d.id}`, undefined, 'Domain deactivated', 'DELETE').catch((e) => toast(errorMessage(e), 'danger'))
                    }
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {canManage ? <InlineAdd label="New domain" placeholder="students.abc.edu" onAdd={(v) => run(`/admin/universities/${u.id}/domains`, { domain: v }, 'Domain added')} /> : null}
        </div>
        <div>
          <p className="micro mb-2">Departments [{u.departments.length}]</p>
          <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
            {u.departments.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 text-sm">
                <span className={d.is_active ? undefined : 'text-ink-3 line-through'}>{d.name}</span>
                {canManage ? (
                  <button
                    type="button"
                    className="text-xs text-ink-3 underline-offset-2 hover:underline"
                    onClick={() =>
                      run(`/admin/departments/${d.id}`, { name: d.name, code: d.code, is_active: !d.is_active }, d.is_active ? 'Department hidden' : 'Department restored', 'PATCH').catch(
                        (e) => toast(errorMessage(e), 'danger'),
                      )
                    }
                  >
                    {d.is_active ? 'Hide' : 'Restore'}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {canManage ? <InlineAdd label="New department" placeholder="Electrical Engineering" onAdd={(v) => run(`/admin/universities/${u.id}/departments`, { name: v }, 'Department added')} /> : null}
        </div>
      </div>
    </Card>
  )
}

export default function Universities() {
  const { can, admin } = useAuth()
  const [creating, setCreating] = useState(false)
  const q = useQuery({ queryKey: ['universities'], queryFn: () => api<University[]>('/admin/universities') })
  const canManage = can('universities.manage')
  return (
    <>
      <PageHeader
        title="Universities"
        count={q.data?.length}
        description="Registration is only possible with an email address on an active university domain."
        actions={
          canManage && !admin?.university_id ? (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              Add university
            </Button>
          ) : null
        }
      />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState title="No universities" body="Add the first university to open registration." />
      ) : (
        <div className="flex flex-col gap-5">
          {q.data.map((u) => (
            <UniversityCard key={u.id} u={u} canManage={canManage} />
          ))}
        </div>
      )}
      <CreateUniversity open={creating} onClose={() => setCreating(false)} />
    </>
  )
}
