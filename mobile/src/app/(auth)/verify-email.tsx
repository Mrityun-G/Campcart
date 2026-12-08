import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { Body, CtaButton, Display, Header, Notice, Screen, s } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import type { AuthResponse } from '@/lib/types'
import { colors, fonts, radius, space } from '@/theme'

const LENGTH = 6

export default function VerifyEmail() {
  const { email = '', devOtp = '' } = useLocalSearchParams<{ email: string; devOtp?: string }>()
  const { signIn } = useAuth()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [dev, setDev] = useState(devOtp)
  const [cooldown, setCooldown] = useState(45)
  const input = useRef<ComponentRef<typeof TextInput>>(null)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  async function verify(value = code) {
    setError(null)
    try {
      const res = await api<AuthResponse>('/auth/verify-email', { method: 'POST', body: { email, code: value }, noAuthRetry: true })
      await signIn(res)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
      if (e instanceof ApiError && e.code === 'already_verified') setTimeout(() => router.replace('/login'), 1200)
    }
  }

  async function resend() {
    setError(null)
    try {
      const r = await api<{ message: string; dev_otp?: string }>('/auth/resend-verification', { method: 'POST', body: { email }, noAuthRetry: true })
      setInfo(r.message ?? 'A new code is on its way.')
      if (r.dev_otp) setDev(r.dev_otp)
      setCooldown(60)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send a new code.')
    }
  }

  return (
    <Screen keyboard header={<Header onBack={() => router.replace('/login')} />}>
      <Display size={44}>Check your inbox</Display>
      <Body muted style={{ marginTop: space.sm, marginBottom: space.xl }}>
        Enter the 6-digit code we sent to <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>{email}</Text>.
      </Body>
      {dev ? (
        <View style={{ marginBottom: space.lg }}>
          <Notice tone="warning" title={`Development code: ${dev}`}>
            Shown only because the server runs without email (DEV_EXPOSE_OTP). Production builds email the code.
          </Notice>
        </View>
      ) : null}

      <Pressable onPress={() => input.current?.focus()} accessibilityLabel="Verification code" style={styles.boxes}>
        {Array.from({ length: LENGTH }, (_, i) => (
          <View key={i} style={[styles.box, code.length === i && styles.boxActive, !!error && styles.boxError]}>
            <Text style={styles.digit}>{code[i] ?? ''}</Text>
          </View>
        ))}
        <TextInput
          ref={input}
          value={code}
          onChangeText={(v) => {
            const digits = v.replace(/\D/g, '').slice(0, LENGTH)
            setCode(digits)
            setError(null)
            if (digits.length === LENGTH) void verify(digits)
          }}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={LENGTH}
          autoFocus
          accessibilityLabel="6-digit verification code"
          style={styles.hidden}
        />
      </Pressable>

      {error ? <Text style={[s.error, { marginTop: space.md }]}>{error}</Text> : null}
      {info ? <Text style={[s.hint, { marginTop: space.md }]}>{info}</Text> : null}

      <CtaButton title="Verify email" onPress={() => verify()} disabled={code.length !== LENGTH} style={{ marginTop: space.xl }} />
      <Pressable onPress={resend} disabled={cooldown > 0} accessibilityRole="button" style={{ alignSelf: 'center', padding: space.md, marginTop: space.md }}>
        <Text style={[s.link, cooldown > 0 && { color: colors.ink3 }]}>{cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}</Text>
      </Pressable>
    </Screen>
  )
}

const styles = StyleSheet.create({
  boxes: { flexDirection: 'row', gap: 8, justifyContent: 'space-between' },
  box: { flex: 1, maxWidth: 56, aspectRatio: 0.85, borderRadius: radius.sm, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  boxActive: { borderColor: colors.cobalt },
  boxError: { borderColor: colors.danger },
  digit: { fontFamily: fonts.semibold, fontSize: 26, color: colors.ink },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
})
