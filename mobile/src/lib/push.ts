/**
 * Push notifications (Expo push service).
 *
 * Privacy: we only ask for notification permission when the student turns notifications on, and
 * the only thing sent to CampCart is the Expo push token + platform. No device identifiers,
 * contacts, location or other device information is collected.
 *
 * Remote push needs a physical device and, on Android, a development/production build (Expo Go
 * on Android does not support remote push since SDK 53). In those cases we skip quietly and the
 * student still gets in-app notifications.
 */
import Constants, { ExecutionEnvironment } from 'expo-constants'
import * as Device from 'expo-device'
import { AndroidImportance } from 'expo-notifications'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

import { api } from './api'

export type PushResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'web' | 'simulator' | 'expo_go_android' | 'denied' | 'no_project_id' | 'error'; message: string }

let currentToken: string | null = null

export const pushSupported = Platform.OS !== 'web'

if (pushSupported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: true,
    }),
  })
}

function unsupported(): PushResult | null {
  if (Platform.OS === 'web') return { ok: false, reason: 'web', message: 'Push notifications are available in the iOS and Android apps.' }
  if (!Device.isDevice) return { ok: false, reason: 'simulator', message: 'Push notifications need a physical phone.' }
  if (Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient)
    return { ok: false, reason: 'expo_go_android', message: 'Expo Go on Android cannot receive push notifications. Use a development build.' }
  return null
}

export async function permissionStatus(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  if (unsupported()) return 'unsupported'
  const { status } = await Notifications.getPermissionsAsync()
  return status as 'granted' | 'denied' | 'undetermined'
}

/**
 * Register this device for push. `ask` = show the OS permission prompt if not yet decided
 * (only from an explicit user action). Without `ask` we register only if already granted.
 */
export async function registerForPush(ask: boolean): Promise<PushResult> {
  const blocked = unsupported()
  if (blocked) return blocked
  try {
    if (Platform.OS === 'android') {
      // The channel must exist before the token is requested so Android 13+ shows the prompt.
      await Notifications.setNotificationChannelAsync('default', {
        name: 'CampCart',
        importance: AndroidImportance.DEFAULT,
        lightColor: '#1D3FD8',
      })
    }
    let { status } = await Notifications.getPermissionsAsync()
    if (status !== 'granted' && ask) status = (await Notifications.requestPermissionsAsync()).status
    if (status !== 'granted') return { ok: false, reason: 'denied', message: 'Notifications are turned off for CampCart in your phone settings.' }
    const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId
    if (!projectId) return { ok: false, reason: 'no_project_id', message: 'This build has no EAS project ID configured, so push is unavailable.' }
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
    await api('/students/me/push-tokens', { method: 'POST', body: { token, platform: Platform.OS } })
    currentToken = token
    return { ok: true, token }
  } catch (e) {
    return { ok: false, reason: 'error', message: e instanceof Error ? e.message : 'Could not turn on notifications.' }
  }
}

/** Called on sign-out so this phone stops receiving the previous student's notifications. */
export async function unregisterPush(): Promise<void> {
  if (!currentToken) return
  try {
    await api('/students/me/push-tokens', { method: 'DELETE', body: { token: currentToken, platform: Platform.OS } })
  } catch {
    /* the server also drops tokens Expo reports as invalid */
  }
  currentToken = null
}

/** Map a notification payload (type/entity_type/entity_id from the backend) to an app route. */
export function routeForNotification(data: { entity_type?: string | null; entity_id?: string | null; type?: string } | undefined): string | null {
  if (!data?.entity_type || !data.entity_id) return data?.type?.startsWith('student.') ? '/verification' : null
  const id = data.entity_id
  switch (data.entity_type) {
    case 'offer':
      return `/offer/${id}`
    case 'transaction':
      return `/transaction/${id}`
    case 'conversation':
      return `/conversation/${id}`
    case 'product':
      return `/product/${id}`
    case 'student':
      return '/verification'
    case 'report':
    case 'complaint':
      return '/reports'
    default:
      return null
  }
}
