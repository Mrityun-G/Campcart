import { useQuery } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'

import { api } from './api'

/** True while this screen is the focused one — used to pause polling on screens in the back stack. */
export function useIsScreenFocused(): boolean {
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, []),
  )
  return focused
}

export function useNotificationBadge() {
  return useQuery({
    queryKey: ['unread', 'notifications'],
    queryFn: () => api<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  })
}

export type AppConfig = {
  provider: string
  otp_length: number
  otp_ttl_minutes: number
  payment_methods: ('cash' | 'upi' | 'other_offline')[]
  offer_expiry_hours: number
  listing_min_images: number
  listing_max_images: number
  listing_max_videos: number
  max_image_mb: number
  max_video_mb: number
}

/** Marketplace rules set by administrators (payment methods, media limits...). */
export function useAppConfig() {
  return useQuery({ queryKey: ['config'], queryFn: () => api<AppConfig>('/auth/config'), staleTime: 10 * 60_000 })
}
