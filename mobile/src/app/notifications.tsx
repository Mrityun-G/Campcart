import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { View } from 'react-native'

import { Button, Card, Display, EmptyState, ErrorState, Loading, ListItem, Screen, StatusPill, useToast } from '@/components/ui'
import { api, errorMessage, type Paged } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { routeForNotification } from '@/lib/push'
import type { Notification } from '@/lib/types'
import { space } from '@/theme'

type NotificationPage = Paged<Notification> & { unread: number }

export default function NotificationsScreen() {
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<NotificationPage>('/notifications', { query: { page_size: 100 } }) })
  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] })
      void qc.invalidateQueries({ queryKey: ['unread', 'notifications'] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  const open = async (n: Notification) => {
    try {
      if (!n.read) await api(`/notifications/${n.id}/read`, { method: 'POST' })
      await qc.invalidateQueries({ queryKey: ['notifications'] })
      await qc.invalidateQueries({ queryKey: ['unread', 'notifications'] })
      const path = routeForNotification({ entity_type: n.entity_type, entity_id: n.entity_id, type: n.type })
      if (path) router.push(path as never)
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }

  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Display size={34}>Notifications</Display>
        {q.data?.unread ? <Button title="Read all" size="sm" variant="ghost" onPress={() => markAll.mutate()} /> : null}
      </View>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.items.length ? (
        <View style={{ marginTop: space.md }}>
          {q.data.items.map((n) => (
            <Card key={n.id} onPress={() => void open(n)} style={{ marginBottom: space.sm }} label={n.title}>
              <ListItem title={n.title} subtitle={n.body} right={<StatusPill status={n.read ? 'neutral' : 'pending'} label={n.read ? dateTime(n.created_at) : 'New'} />} />
            </Card>
          ))}
        </View>
      ) : <EmptyState icon="bell" title="You’re all caught up" body="Offers, listing decisions and deal updates will show up here." />}
    </Screen>
  )
}
