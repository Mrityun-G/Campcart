import QRCode from 'qrcode'
import { ShieldCheck, ShieldOff } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button, Card, errorMessage, Field, Input, KeyValues, PageHeader, StatusBadge, useToast } from '../components/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { dateTime, humanize } from '../lib/format'

function CodeInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      pattern="\d{6}"
      required
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      className="max-w-[12rem] text-center text-lg tracking-[0.4em]"
    />
  )
}

export default function Account() {
  const { admin, refreshProfile } = useAuth()
  const toast = useToast()
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // The QR code is rendered locally — the secret never leaves the browser except to our own API.
  useEffect(() => {
    if (!setup) return setQr(null)
    QRCode.toDataURL(setup.otpauth_url, { margin: 1, width: 220, color: { dark: '#0e0f12', light: '#fbfaf7' } })
      .then(setQr)
      .catch(() => setQr(null))
  }, [setup])

  if (!admin) return null

  async function act(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="Account" description="Your administrator profile and sign-in security." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Profile">
          <KeyValues
            items={[
              ['Name', admin.full_name],
              ['Email', admin.email],
              ['Role', humanize(admin.role)],
              ['Scope', admin.university_id ? 'One university' : 'All universities'],
              ['Last sign-in', dateTime(admin.last_login_at)],
              ['Permissions', admin.permissions.length],
            ]}
          />
          <ul className="mt-5 flex flex-wrap gap-1.5">
            {admin.permissions.map((p) => (
              <li key={p} className="rounded-full bg-sunken px-2.5 py-0.5 font-mono text-[11px] text-ink-2">
                {p}
              </li>
            ))}
          </ul>
        </Card>

        <Card
          title="Two-factor authentication"
          actions={admin.mfa_enabled ? <StatusBadge status="active" label="On" /> : <StatusBadge status="warning" label="Off" />}
        >
          {admin.mfa_enabled ? (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                void act(async () => {
                  await api('/admin/auth/mfa/disable', { method: 'POST', body: { code } })
                  await refreshProfile()
                  setCode('')
                  toast('Two-factor authentication turned off')
                })
              }}
            >
              <p className="flex items-center gap-2 text-sm text-ink-2">
                <ShieldCheck className="size-4 text-success" aria-hidden /> Sign-in requires a code from your authenticator app.
              </p>
              <Field label="Current code to turn it off" htmlFor="mfa-off">
                <CodeInput id="mfa-off" value={code} onChange={setCode} />
              </Field>
              {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
              <div>
                <Button type="submit" variant="danger" loading={busy} disabled={code.length !== 6} icon={<ShieldOff className="size-4" />}>
                  Turn off two-factor
                </Button>
              </div>
            </form>
          ) : !setup ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-ink-2">
                Protect this account with a time-based code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). Strongly
                recommended for every administrator.
              </p>
              {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
              <div>
                <Button
                  variant="accent"
                  loading={busy}
                  onClick={() =>
                    act(async () => {
                      setSetup(await api<{ secret: string; otpauth_url: string }>('/admin/auth/mfa/setup', { method: 'POST' }))
                    })
                  }
                >
                  Set up two-factor
                </Button>
              </div>
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                void act(async () => {
                  await api('/admin/auth/mfa/enable', { method: 'POST', body: { code } })
                  await refreshProfile()
                  setSetup(null)
                  setCode('')
                  toast('Two-factor authentication is on. Other sessions were signed out.')
                })
              }}
            >
              <ol className="list-inside list-decimal text-sm text-ink-2">
                <li>Scan the QR code with your authenticator app.</li>
                <li>Enter the 6-digit code it shows.</li>
              </ol>
              <div className="flex flex-wrap items-center gap-5">
                {qr ? <img src={qr} alt="QR code for your authenticator app" className="size-[180px] rounded-xl border border-line" /> : null}
                <div className="min-w-0 text-xs text-ink-3">
                  Can't scan? Enter this key manually:
                  <code className="mt-1 block rounded-lg bg-sunken px-2 py-1.5 font-mono text-sm break-all text-ink select-all">{setup.secret}</code>
                </div>
              </div>
              <Field label="Code from the app" htmlFor="mfa-on">
                <CodeInput id="mfa-on" value={code} onChange={setCode} />
              </Field>
              {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
              <div className="flex gap-2">
                <Button type="submit" variant="accent" loading={busy} disabled={code.length !== 6}>
                  Turn on
                </Button>
                <Button variant="ghost" onClick={() => setSetup(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </>
  )
}
