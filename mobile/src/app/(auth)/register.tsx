import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'

import { Body, Check, CtaButton, Display, ErrorState, Footer, Header, Input, Loading, Micro, Notice, Picker, Row, Screen, Segmented } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import type { University } from '@/lib/types'
import { EMPTY_REGISTRATION as EMPTY, validateRegistrationStep as validateStep, type RegistrationForm as Form } from '@/lib/validation'
import { colors, space } from '@/theme'

export default function Register() {
  const unis = useQuery({ queryKey: ['universities'], queryFn: () => api<University[]>('/universities') })
  const [step, setStep] = useState(0)
  const [f, setF] = useState<Form>(EMPTY)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const uni = useMemo(() => unis.data?.find((u) => u.id === f.university_id), [unis.data, f.university_id])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((x) => ({ ...x, [k]: v }))
    setErrors((e) => ({ ...e, [k]: '' }))
  }

  function next() {
    const e = validateStep(step, f, uni)
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setStep((n) => n + 1)
  }

  async function submit() {
    setServerError(null)
    try {
      const body = {
        ...f,
        email: f.email.trim().toLowerCase(),
        full_name: f.full_name.trim(),
        registration_number: f.registration_number.trim(),
        semester: f.semester ? Number(f.semester) : null,
        phone: f.phone.trim() || null,
      }
      const r = await api<{ email: string; dev_otp?: string }>('/auth/register', { method: 'POST', body, noAuthRetry: true })
      router.replace({ pathname: '/verify-email', params: { email: r.email, devOtp: r.dev_otp ?? '' } })
    } catch (e) {
      if (e instanceof ApiError) {
        const fe = e.fieldErrors
        setErrors(fe)
        setServerError(e.message)
        if (['email', 'password', 'confirm_password', 'full_name', 'university_id', 'email_taken', 'email_domain_not_allowed'].some((k) => fe[k] || e.code === k)) setStep(0)
        else if (['department_id', 'registration_number', 'academic_year', 'semester', 'phone'].some((k) => fe[k]) || e.code === 'registration_number_taken' || e.code === 'invalid_department') setStep(1)
      } else setServerError('Something went wrong. Please try again.')
    }
  }

  const steps = ['Account', 'Studies', 'How you’ll use it']

  return (
    <Screen
      keyboard
      header={<Header title={`Step ${step + 1} of 3`} onBack={step ? () => setStep(step - 1) : undefined} />}
      footer={
        <Footer>
          {step < 2 ? <CtaButton title="Continue" onPress={next} disabled={!unis.data} /> : <CtaButton title="Create account" onPress={submit} disabled={!agreed} />}
        </Footer>
      }
    >
      <Row gap={6} style={{ marginBottom: space.lg }}>
        {steps.map((t, i) => (
          <View key={t} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= step ? colors.cobalt : colors.line }} />
        ))}
      </Row>
      <Micro>{steps[step]}</Micro>
      <Display size={40} style={{ marginTop: 4, marginBottom: space.lg }}>
        {step === 0 ? 'Join your campus' : step === 1 ? 'Your studies' : 'Buy, sell or both'}
      </Display>
      {serverError ? (
        <View style={{ marginBottom: space.lg }}>
          <Notice tone="danger" title={serverError} />
        </View>
      ) : null}

      {unis.isPending ? <Loading /> : unis.isError ? <ErrorState error={unis.error} onRetry={() => unis.refetch()} /> : null}

      {unis.data && step === 0 ? (
        <>
          {unis.data.length === 0 ? (
            <Notice tone="warning" title="No universities yet">
              CampCart hasn&apos;t been opened at any university yet. Ask your university&apos;s CampCart administrator.
            </Notice>
          ) : null}
          <Picker
            label="University"
            required
            value={f.university_id}
            options={unis.data.map((u) => ({ value: u.id, label: u.name, hint: u.email_domains.map((d) => '@' + d).join(', ') }))}
            onChange={(v) => {
              set('university_id', v)
              set('department_id', '')
            }}
            error={errors.university_id}
          />
          <Input label="Full name" required value={f.full_name} onChangeText={(v) => set('full_name', v)} autoComplete="name" textContentType="name" error={errors.full_name} />
          <Input
            label="University email"
            required
            value={f.email}
            onChangeText={(v) => set('email', v)}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            placeholder={uni?.email_domains[0] ? `name@${uni.email_domains[0]}` : 'name@university.edu'}
            hint="We'll send a 6-digit code to confirm it's yours."
            error={errors.email}
          />
          <Input label="Password" required value={f.password} onChangeText={(v) => set('password', v)} secureToggle autoComplete="new-password" textContentType="newPassword" hint="8+ characters with a letter and a number" error={errors.password} />
          <Input label="Confirm password" required value={f.confirm_password} onChangeText={(v) => set('confirm_password', v)} secureToggle autoComplete="new-password" error={errors.confirm_password} />
        </>
      ) : null}

      {unis.data && step === 1 && uni ? (
        <>
          <Picker label="Department" required value={f.department_id} options={uni.departments.map((d) => ({ value: d.id, label: d.name, hint: d.code ?? undefined }))} onChange={(v) => set('department_id', v)} error={errors.department_id} />
          <Input label="Registration / roll number" required value={f.registration_number} onChangeText={(v) => set('registration_number', v)} autoCapitalize="characters" error={errors.registration_number} hint="Used by your university's admins to confirm enrollment. Never shown to other students." />
          <Picker label="Academic year" required value={f.academic_year} options={Array.from({ length: uni.max_academic_year }, (_, i) => ({ value: i + 1, label: `Year ${i + 1}` }))} onChange={(v) => set('academic_year', v)} error={errors.academic_year} />
          <Input label="Semester (optional)" value={f.semester} onChangeText={(v) => set('semester', v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={2} error={errors.semester} />
          <Input label="Phone (optional)" value={f.phone} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" autoComplete="tel" error={errors.phone} hint="Only shared with a buyer if you choose “phone” as the contact method on a listing." />
        </>
      ) : null}

      {unis.data && step === 2 ? (
        <>
          <Segmented
            value={f.account_role}
            onChange={(v) => set('account_role', v)}
            options={[
              { value: 'buyer', label: 'Buy' },
              { value: 'seller', label: 'Sell' },
              { value: 'both', label: 'Both' },
            ]}
          />
          <Body muted style={{ marginTop: space.md, marginBottom: space.xl }}>
            {f.account_role === 'buyer'
              ? 'Browse listings, save a wish list, make offers and meet sellers on campus.'
              : f.account_role === 'seller'
                ? 'List things you no longer need. Each listing is checked by your campus admins before it goes live.'
                : 'Do both — switch between buyer and seller mode any time from your profile.'}
          </Body>
          <Notice tone="info" title="What happens next">
            {`1. Confirm your email with the code we send.\n2. ${uni?.short_name ?? 'Your university'}'s CampCart admins confirm you're enrolled.\n3. Start buying and selling with verified students.`}
          </Notice>
          <View style={{ height: space.lg }} />
          <Check
            checked={agreed}
            onChange={setAgreed}
            label="I'm a current student and I'll follow the marketplace rules"
            description="No counterfeit, illegal or unsafe items. Deals are settled in person — CampCart does not handle payments."
          />
        </>
      ) : null}
    </Screen>
  )
}
