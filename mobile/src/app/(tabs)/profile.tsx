import { useMutation, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { View } from 'react-native'

import { Avatar, Button, Card, Display, ListItem, Micro, Notice, Row, Screen, Small, useToast, VerifiedMark } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import type { Me } from '@/lib/types'
import { space } from '@/theme'

export default function ProfileScreen() {
  const { me, mode, setMode, setMe, signOut } = useAuth()
  const toast = useToast()
  const qc = useQueryClient()
  const roles = useMutation({
    mutationFn: (wanted: string[]) => api<Me>('/students/me/roles', { method: 'PUT', body: { roles: wanted } }),
    onSuccess: (next) => {
      setMe(next)
      void qc.invalidateQueries()
      toast('Your marketplace roles were updated')
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  if (!me) return null

  const toggleRole = (role: 'buyer' | 'seller') => {
    const next = new Set(me.roles)
    if (next.has(role)) {
      if (next.size === 1) {
        toast('Keep at least one marketplace role enabled', 'info')
        return
      }
      next.delete(role)
    } else next.add(role)
    roles.mutate([...next])
  }

  return (
    <Screen>
      <Display size={34}>Your profile</Display>
      <Card style={{ marginTop: space.lg }}>
        <Row gap={space.md}>
          <Avatar name={me.full_name} url={me.avatar_url} size={58} />
          <View style={{ flex: 1 }}>
            <Row gap={6}>
              <Micro>{me.full_name}</Micro>
              {me.status === 'verified' ? <VerifiedMark /> : null}
            </Row>
            <Small>{me.department?.name ?? 'Student'} · {me.university.short_name ?? me.university.name}</Small>
            <Small>{me.email}</Small>
          </View>
        </Row>
      </Card>

      <Micro style={{ marginTop: space.xl, marginBottom: space.sm }}>I’m using CampCart to</Micro>
      <Card>
        <ListItem title="Buy from campus" subtitle={me.roles.includes('buyer') ? 'Enabled' : 'Enable to browse, save and make offers'} right={<Button title={me.roles.includes('buyer') ? 'Turn off' : 'Enable'} size="sm" variant={me.roles.includes('buyer') ? 'secondary' : 'accent'} loading={roles.isPending} onPress={() => toggleRole('buyer')} />} />
        <ListItem title="Sell to campus" subtitle={me.roles.includes('seller') ? 'Enabled' : 'Enable to create and manage listings'} right={<Button title={me.roles.includes('seller') ? 'Turn off' : 'Enable'} size="sm" variant={me.roles.includes('seller') ? 'secondary' : 'accent'} loading={roles.isPending} onPress={() => toggleRole('seller')} />} />
      </Card>
      {me.roles.includes(mode) && me.roles.length > 1 ? (
        <View style={{ marginTop: space.md }}>
          <Button title={`Switch to ${mode === 'buyer' ? 'seller' : 'buyer'} mode`} icon="repeat" variant="secondary" onPress={async () => {
            const next = mode === 'buyer' ? 'seller' : 'buyer'
            await setMode(next)
            router.replace(next === 'seller' ? '/seller' : '/')
          }} />
        </View>
      ) : null}
      <Notice tone="info" title={`Student verification: ${me.status.replaceAll('_', ' ')}`} />
      <Card style={{ marginTop: space.lg }}>
        <ListItem icon="edit-2" title="Edit profile and settings" onPress={() => router.push('/settings')} />
        <ListItem icon="heart" title="Wishlist" onPress={() => router.push('/wishlist')} />
        <ListItem icon="bell" title="Notifications" onPress={() => router.push('/notifications')} />
        <ListItem icon="flag" title="My reports" onPress={() => router.push('/reports')} />
        <ListItem icon="help-circle" title="Help & safety" onPress={() => router.push('/help')} />
        {me.roles.includes('seller') ? <ListItem icon="bar-chart-2" title="Sales history" onPress={() => router.push('/sales')} /> : null}
      </Card>
      <View style={{ marginTop: space.lg }}>
        <Button title="Sign out" icon="log-out" variant="danger" onPress={() => signOut()} />
      </View>
      <Small style={{ textAlign: 'center', marginTop: space.md }}>Buy Smart. Sell Easy. Stay Connected.</Small>
    </Screen>
  )
}
