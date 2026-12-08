import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text } from 'react-native'

import { Body, CtaButton, Display, Gap, Header, Input, Notice, Screen, s } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import type { AuthResponse } from '@/lib/types'
import { space } from '@/theme'

export default function Login() {
  const { signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [unverified, setUnverified] = useState(false)

  async function submit() {
    setError(null)
    setUnverified(false)
    try {
      const res = await api<AuthResponse>('/auth/login', { method: 'POST', body: { email: email.trim(), password }, noAuthRetry: true })
      await signIn(res)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'email_not_verified') setUnverified(true)
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    }
  }

  async function resend() {
    try {
      const r = await api<{ dev_otp?: string }>('/auth/resend-verification', { method: 'POST', body: { email: email.trim() }, noAuthRetry: true })
      router.push({ pathname: '/verify-email', params: { email: email.trim(), devOtp: r.dev_otp ?? '' } })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send a new code.')
    }
  }

  return (
    <Screen header={<Header />} keyboard>
        <Display size={48}>Welcome back</Display>
        <Body muted style={{ marginTop: space.sm, marginBottom: space.xl }}>
          Sign in with your university email.
        </Body>
        {error ? (
          <>
            <Notice tone="danger" title={error}>
              {unverified ? 'Enter the 6-digit code we emailed you to finish setting up your account.' : undefined}
            </Notice>
            {unverified ? <CtaButton title="Send me a new code" onPress={resend} style={{ marginTop: space.md }} /> : null}
            <Gap />
          </>
        ) : null}
        <Input label="University email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" placeholder="you@university.edu" />
        <Input label="Password" value={password} onChangeText={setPassword} secureToggle autoComplete="current-password" textContentType="password" onSubmitEditing={submit} returnKeyType="go" />
        <Pressable onPress={() => router.push({ pathname: '/forgot-password', params: { email } })} hitSlop={10} accessibilityRole="link" style={{ alignSelf: 'flex-end', marginBottom: space.xl }}>
          <Text style={s.link}>Forgot password?</Text>
        </Pressable>
        <CtaButton title="Sign in" onPress={submit} disabled={!email.includes('@') || !password} />
        <Pressable onPress={() => router.replace('/register')} accessibilityRole="link" style={{ alignSelf: 'center', marginTop: space.xl, padding: space.sm }}>
          <Text style={s.small}>
            New to CampCart? <Text style={s.link}>Create an account</Text>
          </Text>
        </Pressable>
    </Screen>
  )
}
