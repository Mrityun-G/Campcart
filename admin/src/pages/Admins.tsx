import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'

import { Button, Checkbox, Dialog, EmptyState, ErrorState, errorMessage, Field, Input, Loading, PageHeader, ReasonDialog, Select, StatusBadge, Table, Td } from '../components/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { dateTime, humanize } from '../lib/format'
import { useAdminAction } from '../lib/hooks'
import { ALL_PERMISSIONS, ROLE_DEFAULTS, type Admin, type AdminRole, type Permission, type University } from '../lib/types'

const PERMISSION_LABELS: Record<Permission, string> = {
  'students.read': 'View students & dashboard',
  'students.verify': 'Verify / reject enrollment',
  'students.moderate': 'Suspend, block, reactivate students',
  'products.review': 'Review and moderate listings',
  'offers.read': 'View offers',
  'transactions.read': 'View transactions',
  'transactions.resolve': 'Resolve disputes',
  'complaints.manage': 'Handle complaints & investigate chats',
  'audit.read': 'Read and export the audit log',
  'universities.manage': 'Manage universities & domains',
  'settings.manage': 'Change system settings & categories',
  'admins.manage': 'Manage administrators',
}

function PermissionPicker({ value, onChange }: { value: Permission[]; onChange: (p: Permission[]) => void }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="micro mb-2">Permissions</legend>
      {ALL_PERMISSIONS.map((p) => (
        <Checkbox
          key={p}
          label={PERMISSION_LABELS[p]}
          checked={value.includes(p)}
          onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))}
        />
      ))}
    </fieldset>
  )
}

function CreateAdmin({ onClose, universities, isSuper }: { onClose: () => void; universities: University[]; isSuper: boolean }) {
  const run = useAdminAction([['admins']])
  const [form, setForm] = useState({ email: '', full_name: '', role: 'moderator' as AdminRole, university_id: '', password: '' })
  const [perms, setPerms] = useState<Permission[]>(ROLE_DEFAULTS.moderator)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onClose={onClose} title="Add administrator" wide>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await run(
              '/admin/admins',
              { ...form, email: form.email.trim(), full_name: form.full_name.trim(), university_id: form.university_id || null, permissions: perms },
              'Administrator created',
            )
            onClose()
          } catch (x) {
            setError(errorMessage(x))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field label="Full name" htmlFor="a-name">
          <Input id="a-name" required minLength={2} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </Field>
        <Field label="Work email" htmlFor="a-email" hint="Must not be a student account">
          <Input id="a-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Role" htmlFor="a-role">
          <Select
            id="a-role"
            value={form.role}
            onChange={(e) => {
              const role = e.target.value as AdminRole
              setForm({ ...form, role })
              setPerms(ROLE_DEFAULTS[role])
            }}
          >
            <option value="moderator">Moderator</option>
            <option value="support">Support</option>
            {isSuper ? <option value="super_admin">Super admin</option> : null}
          </Select>
        </Field>
        <Field label="University scope" htmlFor="a-uni" hint="Scoped admins only see that university's data">
          <Select id="a-uni" value={form.university_id} onChange={(e) => setForm({ ...form, university_id: e.target.value })}>
            <option value="">All universities</option>
            {universities.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Temporary password" htmlFor="a-pass" hint="8+ characters with a letter and a digit. Share it securely; ask them to enable two-factor authentication.">
            <Input id="a-pass" type="password" autoComplete="new-password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <PermissionPicker value={perms} onChange={setPerms} />
        </div>
        {error ? <p className="text-sm text-danger sm:col-span-2" role="alert">{error}</p> : null}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Create administrator
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function EditAdmin({ target, onClose, isSuper }: { target: Admin; onClose: () => void; isSuper: boolean }) {
  const run = useAdminAction([['admins']])
  const [role, setRole] = useState<AdminRole>(target.role)
  const [perms, setPerms] = useState<Permission[]>(target.permissions)
  const [confirm, setConfirm] = useState(false)
  return (
    <Dialog open onClose={onClose} title={`Edit ${target.full_name}`} wide>
      <div className="flex flex-col gap-5">
        <Field label="Role" htmlFor="e-role">
          <Select id="e-role" value={role} onChange={(e) => setRole(e.target.value as AdminRole)} disabled={!isSuper && target.role === 'super_admin'}>
            <option value="moderator">Moderator</option>
            <option value="support">Support</option>
            {isSuper ? <option value="super_admin">Super admin</option> : null}
          </Select>
        </Field>
        <PermissionPicker value={perms} onChange={setPerms} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => setConfirm(true)}>
            Save changes
          </Button>
        </div>
      </div>
      <ReasonDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Confirm change"
        confirmLabel="Save"
        tone="accent"
        onConfirm={async (reason) => {
          await run(`/admin/admins/${target.id}`, { role, permissions: perms, reason }, 'Administrator updated', 'PATCH')
          onClose()
        }}
      />
    </Dialog>
  )
}

export default function Admins() {
  const { admin: me } = useAuth()
  const run = useAdminAction([['admins']])
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Admin | null>(null)
  const [toggling, setToggling] = useState<Admin | null>(null)
  const q = useQuery({ queryKey: ['admins'], queryFn: () => api<Admin[]>('/admin/admins') })
  const unis = useQuery({ queryKey: ['universities'], queryFn: () => api<University[]>('/admin/universities') })
  const isSuper = me?.role === 'super_admin'
  const uniName = (id: string | null) => (id ? (unis.data?.find((u) => u.id === id)?.short_name ?? unis.data?.find((u) => u.id === id)?.name ?? 'One university') : 'All')

  return (
    <>
      <PageHeader
        title="Administrators"
        count={q.data?.length}
        description="Administrator accounts are created here or with the CLI script — never self-registered."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
            Add administrator
          </Button>
        }
      />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState title="No administrators" />
      ) : (
        <Table label="Administrators" head={['Name', 'Role', 'Scope', 'Two-factor', 'Last sign-in', 'Status', '']}>
          {q.data.map((a) => (
            <tr key={a.id}>
              <Td>
                <span className="font-semibold">{a.full_name}</span>
                {a.id === me?.id ? <span className="ml-2 text-xs text-ink-3">(you)</span> : null}
                <div className="text-xs text-ink-3">{a.email}</div>
              </Td>
              <Td>
                {humanize(a.role)}
                <div className="text-xs text-ink-3">{a.permissions.length} permissions</div>
              </Td>
              <Td className="text-ink-2">{uniName(a.university_id)}</Td>
              <Td>{a.mfa_enabled ? <StatusBadge status="active" label="On" /> : <StatusBadge status="warning" label="Off" />}</Td>
              <Td className="text-ink-2">{dateTime(a.last_login_at)}</Td>
              <Td>
                <StatusBadge status={a.is_active ? 'active' : 'inactive'} label={a.is_active ? 'Active' : 'Deactivated'} />
              </Td>
              <Td>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(a)} disabled={!isSuper && a.role === 'super_admin'}>
                    Edit
                  </Button>
                  {a.id !== me?.id ? (
                    <Button size="sm" variant="ghost" onClick={() => setToggling(a)} disabled={!isSuper && a.role === 'super_admin'}>
                      {a.is_active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  ) : null}
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {creating ? <CreateAdmin onClose={() => setCreating(false)} universities={unis.data ?? []} isSuper={isSuper} /> : null}
      {editing ? <EditAdmin target={editing} onClose={() => setEditing(null)} isSuper={isSuper} /> : null}
      {toggling ? (
        <ReasonDialog
          open
          onClose={() => setToggling(null)}
          title={toggling.is_active ? 'Deactivate administrator' : 'Reactivate administrator'}
          confirmLabel={toggling.is_active ? 'Deactivate' : 'Reactivate'}
          tone={toggling.is_active ? 'danger' : 'primary'}
          description={toggling.is_active ? 'They are signed out everywhere immediately and can no longer sign in.' : 'They will be able to sign in again.'}
          onConfirm={(reason) =>
            run(`/admin/admins/${toggling.id}`, { is_active: !toggling.is_active, reason }, toggling.is_active ? 'Administrator deactivated' : 'Administrator reactivated', 'PATCH')
          }
        />
      ) : null}
    </>
  )
}
