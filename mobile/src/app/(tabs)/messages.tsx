import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Text, View } from 'react-native'

import { Avatar, Body, Card, Display, EmptyState, ErrorState, Loading, Screen, Small, StatusPill } from '@/components/ui'
import { api } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { useIsScreenFocused } from '@/lib/hooks'
import type { Conversation } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

export default function MessagesScreen() {
  const focused = useIsScreenFocused()
  const q = useQuery({ queryKey: ['conversations'], queryFn: () => api<Conversation[]>('/conversations'), refetchInterval: focused ? 20_000 : false })

  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Display size={34}>Messages</Display>
      <Body muted style={{ marginTop: space.xs, marginBottom: space.md }}>Conversations stay private to the students involved in each listing.</Body>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length ? q.data.map((c) => (
        <Card key={c.id} onPress={() => router.push(`/conversation/${c.id}`)} style={{ marginBottom: space.sm }} label={`Message ${c.other.full_name} about ${c.product.title}`}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Avatar name={c.other.full_name} url={c.other.avatar_url} size={48} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
                <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }}>{c.other.full_name}</Text>
                {c.unread ? <StatusPill status="pending" label={`${c.unread} new`} /> : null}
              </View>
              <Small numberOfLines={1}>{c.product.title}</Small>
              <Body numberOfLines={1} muted={!c.unread}>{c.last_message?.body ?? 'Conversation started — say hello.'}</Body>
              {c.last_message ? <Small>{dateTime(c.last_message.created_at)}</Small> : null}
            </View>
          </View>
        </Card>
      )) : <EmptyState icon="message-circle" title="No conversations yet" body="Open a product and message its seller to start a private, product-specific chat." action="Explore listings" onAction={() => router.push('/explore')} />}
    </Screen>
  )
}
