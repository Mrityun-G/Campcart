import { Anton_400Regular } from '@expo-google-fonts/anton'
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import * as Notifications from 'expo-notifications'
import { router, Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { AppState, Platform, View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { ToastProvider } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { AuthProvider, useAuth } from '@/lib/auth'
import { pushSupported, routeForNotification } from '@/lib/push'
import { colors } from '@/theme'

void SplashScreen.preventAutoHideAsync()

// Refetch stale data when the app comes back to the foreground.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'))
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
      },
      mutations: { retry: false },
    },
  })
}

function RootNavigator() {
  const { status, me } = useAuth()
  const signedIn = status === 'signedIn'
  const verified = signedIn && me?.status === 'verified'

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync()
  }, [status])

  // Open the related screen when a push notification is tapped.
  useEffect(() => {
    if (!pushSupported || !verified) return
    const go = (r: Notifications.NotificationResponse | null) => {
      const to = routeForNotification(r?.notification.request.content.data as Parameters<typeof routeForNotification>[0])
      if (to) router.push(to as never)
    }
    void Notifications.getLastNotificationResponseAsync().then(go)
    const sub = Notifications.addNotificationResponseReceivedListener(go)
    return () => sub.remove()
  }, [verified])

  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.paper }, animation: 'slide_from_right' }}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !verified}>
          <Stack.Screen name="verification" />
        </Stack.Protected>
        <Stack.Protected guard={verified}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="product/[id]" />
          <Stack.Screen name="listing/[id]" />
          <Stack.Screen name="offer/[id]" />
          <Stack.Screen name="transaction/[id]" />
          <Stack.Screen name="conversation/[id]" />
          <Stack.Screen name="user/[id]" />
          <Stack.Screen name="report" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          <Stack.Screen name="wishlist" />
          <Stack.Screen name="preferences" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="sales" />
          <Stack.Screen name="reports" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="help" />
        </Stack.Protected>
      </Stack>
      {status === 'loading' ? <View style={{ position: 'absolute', inset: 0, backgroundColor: colors.paper }} accessibilityLabel="Loading CampCart" /> : null}
    </>
  )
}

export default function RootLayout() {
  const [client] = useState(makeQueryClient)
  const [fontsLoaded, fontError] = useFonts({ Anton_400Regular, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold })
  if (!fontsLoaded && !fontError) return null
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <AuthProvider>
          <ToastProvider>
            <StatusBar style="dark" />
            <RootNavigator />
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  )
}
