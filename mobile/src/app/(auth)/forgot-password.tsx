import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'

import { Body, CtaButton, Display, Header, Input, Notice, Screen } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import { space } from '@/theme'

export default function ForgotPassword() {
  const params = useLocalSearchParams<{ email?: string }>()
  const [email, setEmail] = useState(params.email ?? '')
  const [sent, setSent] = useState(false)
  const [dev, setDev] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [done, setDone] = useState(false)

  async function request() {
    setError(null)
    try {
      const r = await api<{ message: string; dev_otp?: string }>('/auth/forgot-password', { method: 'POST', body: { email: email.trim() }, noAuthRetry: true })
      setDev(r.dev_otp ?? null)
      setSent(true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.')
    }
  }

  async function reset() {
    setError(null)
    setFieldErrors({})
    try {
      await api('/auth/reset-password', { method: 'POST', body: { email: email.trim(), code, new_password: password }, noAuthRetry: true })
      setDone(true)
    } catch (e) {
      if (e instanceof ApiError) {
        setFieldErrors(e.fieldErrors)
        setError(e.message)
      } else setError('Something went wrong.')
    }
  }

  if (done)
    return (
      <Screen header={<Header back={false} />}>
        <Display size={44}>Password updated</Display>
        <Body muted style={{ marginVertical: space.lg }}>
          For your safety we signed you out on every device. Sign in with your new password.
        </Body>
        <CtaButton title="Sign in" onPress={() => router.replace('/login')} />
      </Screen>
    )

  return (
    <Screen keyboard header={<Header />}>
      <Display size={44}>{sent ? 'Set a new password' : 'Reset password'}</Display>
      <Body muted style={{ marginTop: space.sm, marginBottom: space.xl }}>
        {sent ? 'If an account exists for that email, we sent a 6-digit code. Enter it with your new password.' : 'Enter your university email and we will send you a reset code.'}
      </Body>
      <View style={{ gap: space.md, marginBottom: error || dev ? space.lg : 0 }}>
        {error ? <Notice tone="danger" title={error} /> : null}
        {dev ? <Notice tone="warning" title={`Development code: ${dev}`}>Shown only because the server runs without email.</Notice> : null}
      </View>
      <Input label="University email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" editable={!sent} />
      {sent ? (
        <>
          <Input label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" error={fieldErrors.code} />
          <Input label="New password" value={password} onChangeText={setPassword} secureToggle textContentType="newPassword" hint="8+ characters with a letter and a number" error={fieldErrors.new_password} />
          <CtaButton title="Update password" onPress={reset} disabled={code.length !== 6 || password.length < 8} />
        </>
      ) : (
        <CtaButton title="Send code" onPress={request} disabled={!email.includes('@')} />
      )}
    </Screen>
  )
}
