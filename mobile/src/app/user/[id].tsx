import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'

import { Avatar, Body, Button, Card, Display, ErrorState, Header, Loading, Micro, Notice, Row, Screen, Small, useToast, VerifiedMark } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { date, rating, relative } from '@/lib/format'
import type { Profile } from '@/lib/types'
import { fonts, space } from '@/theme'

export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['student-profile', id], queryFn: () => api<Profile>(`/students/${id}/profile`) })
  const block = useMutation({
    mutationFn: (blocked: boolean) => api(blocked ? `/blocks/${id}` : '/blocks', {
      method: blocked ? 'DELETE' : 'POST',
      body: blocked ? undefined : { student_id: id, reason: 'Blocked from profile' },
    }),
    onSuccess: (_r, blocked) => {
      toast(blocked ? 'Student blocked' : 'Student unblocked')
      void qc.invalidateQueries({ queryKey: ['student-profile', id] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  if (q.isPending) return <Screen header={<Header title="Student" />}><Loading /></Screen>
  if (q.isError) return <Screen header={<Header title="Student" />}><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>
  const p = q.data
  return (
    <Screen header={<Display size={26}>Campus profile</Display>} onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Card style={{ alignItems: 'center', padding: space.xl }}>
        <Avatar name={p.full_name} url={p.avatar_url} size={86} />
        <Row gap={space.sm} style={{ marginTop: space.md }}>
          <Display size={30}>{p.full_name}</Display>
          {p.verified ? <VerifiedMark size={18} /> : null}
        </Row>
        <Small>{p.department ?? 'Student'} · Year {p.academic_year ?? '—'}</Small>
        <Small>{p.university} · member since {date(p.member_since)}</Small>
        <Row style={{ marginTop: space.md }}>
          <Micro>{rating(p.rating_avg, p.rating_count)}</Micro>
          <Micro>·</Micro>
          <Micro>{p.completed_count} completed deals</Micro>
        </Row>
      </Card>
      <Notice tone="info" title="Verified campus member">
        Profile details are limited to verified students at the same university.
      </Notice>
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
        <Button title="Report" icon="flag" variant="secondary" onPress={() => router.push({ pathname: '/report', params: { type: 'student', id, name: p.full_name } })} style={{ flex: 1 }} />
        <Button title={p.blocked_by_me ? 'Unblock' : 'Block'} icon="slash" variant="danger" loading={block.isPending} onPress={() => block.mutate(p.blocked_by_me)} style={{ flex: 1 }} />
      </View>
      <Display size={24} style={{ marginTop: space.xl, marginBottom: space.sm }}>Recent reviews</Display>
      {p.recent_reviews.length ? p.recent_reviews.map((r) => (
        <Card key={r.id} style={{ marginBottom: space.sm }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Micro>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</Micro>
            <Small>{relative(r.created_at)}</Small>
          </Row>
          <Body style={{ fontFamily: fonts.medium, marginTop: 4 }}>{r.reviewer}</Body>
          <Body muted>{r.comment ?? 'No written comment.'}</Body>
        </Card>
      )) : <Small>No reviews yet. Reviews are only possible after a completed deal.</Small>}
    </Screen>
  )
}
