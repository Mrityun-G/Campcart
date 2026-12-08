import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'

import { BrandMark } from '../components/Layout'
import { CtaButton, errorMessage, Field, Input } from '../components/ui'
import { useAuth } from '../lib/auth'

export default function Login() {
  const { admin, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [step, setStep] = useState<'password' | 'mfa'>('password')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const from = (location.state as { from?: string } | null)?.from ?? '/'

  if (admin) return <Navigate to={from} replace />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await login(email.trim(), password, step === 'mfa' ? otp : undefined)
      if (res.ok) navigate(from, { replace: true })
      else {
        setStep('mfa')
        setOtp('')
      }
    } catch (err) {
      setError(errorMessage(err))
      if (step === 'mfa') setOtp('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-ink p-12 text-on-ink lg:flex">
        <div className="flex items-center gap-3">
          <BrandMark size={52} />
          <span className="micro text-on-ink/70">Administrator portal</span>
        </div>
        <div>
          <p className="display text-[clamp(4rem,9vw,8.5rem)] text-on-ink">
            Buy smart.
            <br />
            Sell easy.
            <br />
            <span className="text-[#8da2ff]">Stay connected.</span>
          </p>
          <div className="mt-10 grid max-w-lg grid-cols-3 gap-6 border-t border-on-ink/20 pt-6 text-sm text-on-ink/70">
            <p>
              <span className="block font-semibold text-on-ink">[Verified]</span>University-only students
            </p>
            <p>
              <span className="block font-semibold text-on-ink">[Reviewed]</span>Every listing, before it goes live
            </p>
            <p>
              <span className="block font-semibold text-on-ink">[Audited]</span>Every admin action, permanently
            </p>
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <form onSubmit={submit} className="w-full max-w-sm" aria-label="Administrator sign in">
          <div className="mb-10 lg:hidden">
            <BrandMark size={52} />
          </div>
          <p className="micro">CampCart admin</p>
          <h1 className="display mt-2 text-6xl">{step === 'password' ? 'Sign in' : 'Verify'}</h1>
          <p className="mt-3 text-sm text-ink-2">
            {step === 'password'
              ? 'Staff accounts only. Student accounts cannot sign in here.'
              : 'Enter the 6-digit code from your authenticator app.'}
          </p>

          <div className="mt-8 flex flex-col gap-4">
            {step === 'password' ? (
              <>
                <Field label="Work email" htmlFor="email">
                  <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
                <Field label="Password" htmlFor="password">
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field>
              </>
            ) : (
              <Field label="Authenticator code" htmlFor="otp">
                <Input
                  id="otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  autoFocus
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  className="text-center text-xl tracking-[0.5em]"
                />
              </Field>
            )}
            {error ? (
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
                {error}
              </p>
            ) : null}
            <CtaButton loading={busy}>{step === 'password' ? 'Continue' : 'Verify & sign in'}</CtaButton>
            {step === 'mfa' ? (
              <button type="button" className="text-sm text-ink-2 underline underline-offset-4" onClick={() => setStep('password')}>
                Use a different account
              </button>
            ) : null}
          </div>
          <p className="mt-10 text-xs text-ink-3">
            Sign-in attempts are rate limited and recorded. Five failed attempts lock the account for 15 minutes.
          </p>
        </form>
      </section>
    </div>
  )
}
