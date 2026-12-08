import { useQuery } from '@tanstack/react-query'
import { Tabs } from 'expo-router'
import type { ColorValue } from 'react-native'

import { Icon, type IconName } from '@/components/ui'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { colors, fonts } from '@/theme'

export const unstable_settings = { anchor: 'index' }

const icon = (name: IconName) => {
  function TabBarIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Icon name={name} color={typeof color === 'string' ? color : undefined} size={size - 2} />
  }
  TabBarIcon.displayName = `TabBarIcon(${name})`
  return TabBarIcon
}

export default function TabsLayout() {
  const { mode } = useAuth()
  const seller = mode === 'seller'
  const unread = useQuery({
    queryKey: ['unread', 'messages'],
    queryFn: () => api<{ unread: number }>('/conversations/unread-count'),
    refetchInterval: 30_000,
  })
  const offers = useQuery({
    queryKey: ['offers', 'awaiting'],
    queryFn: () => api<{ awaiting_your_response: number }>('/offers', { query: { status: 'open', page_size: 1 } }),
    refetchInterval: 60_000,
  })
  const msgBadge = unread.data?.unread || undefined
  const dealBadge = offers.data?.awaiting_your_response || undefined

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.ink3,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line, height: 64, paddingTop: 6 },
        tabBarLabelStyle: { fontFamily: fonts.semibold, fontSize: 11, marginBottom: 6 },
        tabBarBadgeStyle: { backgroundColor: colors.cobalt, color: colors.white, fontFamily: fonts.bold, fontSize: 10 },
        sceneStyle: { backgroundColor: colors.paper },
      }}
    >
      {/* Buyer mode */}
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home'), href: seller ? null : undefined }} />
      <Tabs.Screen name="explore" options={{ title: 'Explore', tabBarIcon: icon('search'), href: seller ? null : undefined }} />
      {/* Seller mode */}
      <Tabs.Screen name="seller" options={{ title: 'Overview', tabBarIcon: icon('bar-chart-2'), href: seller ? undefined : null }} />
      <Tabs.Screen name="listings" options={{ title: 'Listings', tabBarIcon: icon('package'), href: seller ? undefined : null }} />
      {/* Both */}
      <Tabs.Screen name="deals" options={{ title: 'Deals', tabBarIcon: icon('repeat'), tabBarBadge: dealBadge }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarIcon: icon('message-circle'), tabBarBadge: msgBadge }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('user') }} />
    </Tabs>
  )
}
