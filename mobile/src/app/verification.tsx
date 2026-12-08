/**
 * Shown to signed-in students who are not (yet) verified: pending, rejected, suspended or blocked.
 * Marketplace screens are unavailable until an administrator confirms enrollment.
 */
import { useQuery } from '@tanstack/react-query'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { View } from 'react-native'

import { BrandMark } from '@/components/brand'
import { Body, Button, Card, Display, ErrorState, Icon, Loading, Micro, Notice, Row, Screen, Small, StatusPill, useToast } from '@/components/ui'
import { api, errorMessage, upload, type LocalFile } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime, humanize } from '@/lib/format'
import { useIsScreenFocused } from '@/lib/hooks'
import type { VerificationStatus } from '@/lib/types'
import { colors, space } from '@/theme'

export default function Verification() {
  const { me, refreshMe, signOut } = useAuth()
  const toast = useToast()
  const focused = useIsScreenFocused()
  const q = useQuery({
    queryKey: ['verification-status'],
    queryFn: () => api<VerificationStatus>('/students/verification-status'),
    refetchInterval: focused ? 30_000 : false,
  })
  const v = q.data
  const canUpload = v && (v.status === 'pending_verification' || v.status === 'rejected') && v.email_verified
  const hasDoc = v?.steps.some((s) => s.kind === 'enrollment' && s.status === 'pending' && s.has_document)

  async function send(file: LocalFile) {
    try {
      await upload('/students/me/verification-document', file)
      toast('Document sent to your university admins')
      await q.refetch()
      await refreshMe()
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }

  async function pickPhoto(camera: boolean) {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : { granted: true }
    if (!perm.granted) return toast('Camera permission is needed to take a photo', 'error')
    const r = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 })
    if (r.canceled || !r.assets[0]) return
    const a = r.assets[0]
    await send({ uri: a.uri, name: a.fileName ?? 'student-id.jpg', mimeType: a.mimeType ?? 'image/jpeg', file: (a as { file?: Blob }).file })
  }

  async function pickPdf() {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false })
    if (r.canceled || !r.assets[0]) return
    const a = r.assets[0]
    await send({ uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file })
  }

  const heading =
    v?.status === 'rejected' ? 'Verification declined' : v?.status === 'suspended' ? 'Account suspended' : v?.status === 'blocked' ? 'Account blocked' : 'Almost there'

  return (
    <Screen onRefresh={() => void q.refetch().then(() => refreshMe())} refreshing={q.isRefetching}>
      <Row style={{ justifyContent: 'space-between' }}>
        <BrandMark size={40} />
        <Button title="Sign out" variant="ghost" size="sm" onPress={() => signOut()} />
      </Row>
      <Micro style={{ marginTop: space.xl }}>{me?.university.short_name ?? me?.university.name}</Micro>
      <Display size={46} style={{ marginTop: 4 }}>
        {heading}
      </Display>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}
      {v ? (
        <View style={{ gap: space.lg, marginTop: space.lg }}>
          {v.status === 'pending_verification' ? (
            <Body muted>
              {hasDoc
                ? 'Your document is with your university’s CampCart admins. You’ll get a notification as soon as they confirm your enrollment.'
                : 'Your email is confirmed. Your university’s admins now check that you’re a current student before you can buy or sell.'}
            </Body>
          ) : null}
          {v.status_reason ? (
            <Notice tone={v.status === 'rejected' ? 'warning' : 'danger'} title="Reason from the admins">
              {v.status_reason}
            </Notice>
          ) : null}
          {v.status === 'suspended' || v.status === 'blocked' ? (
            <Body muted>Contact your university’s CampCart administrator if you think this is a mistake. Your history is kept.</Body>
          ) : null}

          <Card>
            <Micro>Your steps</Micro>
            <View style={{ marginTop: space.md, gap: space.md }}>
              <Step done={v.email_verified} title="University email confirmed" />
              {v.steps
                .filter((s) => s.kind !== 'email')
                .map((s) => (
                  <View key={s.created_at} style={{ gap: 4 }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Body style={{ flex: 1 }}>Enrollment check{s.has_document ? ' · document uploaded' : ''}</Body>
                      <StatusPill status={s.status === 'approved' ? 'verified' : s.status} label={s.status === 'pending' ? 'With admins' : humanize(s.status)} />
                    </Row>
                    <Small>
                      Submitted {dateTime(s.created_at)}
                      {s.reviewed_at ? ` · reviewed ${dateTime(s.reviewed_at)}` : ''}
                    </Small>
                    {s.notes ? <Small style={{ color: colors.warning }}>{s.notes}</Small> : null}
                  </View>
                ))}
            </View>
          </Card>

          {v.instructions ? (
            <Notice tone="info" title="From your university">
              {v.instructions}
            </Notice>
          ) : null}

          {canUpload ? (
            <Card>
              <Micro>{v.status === 'rejected' ? 'Try again' : 'Speed things up'}</Micro>
              <Body style={{ marginTop: 6 }}>
                Upload a photo of your student ID card or a fee receipt / enrollment letter. Only your university’s admins can see it.
              </Body>
              <View style={{ gap: space.sm, marginTop: space.lg }}>
                <Button title="Take a photo" icon="camera" onPress={() => pickPhoto(true)} />
                <Button title="Choose a photo" icon="image" variant="secondary" onPress={() => pickPhoto(false)} />
                <Button title="Upload a PDF" icon="file-text" variant="secondary" onPress={pickPdf} />
              </View>
              <Small style={{ marginTop: space.md }}>JPEG, PNG, WebP or PDF up to 10 MB.</Small>
            </Card>
          ) : null}

          <Button title="Check status" icon="refresh-cw" variant="ghost" onPress={async () => {
            await q.refetch()
            const m = await refreshMe()
            if (m?.status === 'verified') toast('You’re verified — welcome to CampCart!')
          }} />
        </View>
      ) : null}
    </Screen>
  )
}

function Step({ done, title }: { done: boolean; title: string }) {
  return (
    <Row>
      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: done ? colors.success : colors.line, alignItems: 'center', justifyContent: 'center' }}>
        {done ? <Icon name="check" size={14} color={colors.white} /> : null}
      </View>
      <Body style={{ flex: 1 }}>{title}</Body>
    </Row>
  )
}
