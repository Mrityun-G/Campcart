/**
 * Day + time-slot chooser for campus meet-ups. Pure JS (works on iOS, Android and web) and
 * produces a timezone-aware moment that is always in the future.
 */
import { useMemo } from 'react'
import { ScrollView, View } from 'react-native'

import { space } from '@/theme'
import { Chip, Micro } from './ui'

export function upcomingDays(now: Date, n = 7): Date[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() + i)
    return d
  })
}

/** Half-hour slots from 08:00 to 21:00 that are at least 30 minutes from now. */
export function slotsFor(day: Date, now: Date): Date[] {
  const out: Date[] = []
  for (let m = 8 * 60; m <= 21 * 60; m += 30) {
    const t = new Date(day)
    t.setHours(Math.floor(m / 60), m % 60, 0, 0)
    if (t.getTime() - now.getTime() >= 30 * 60_000) out.push(t)
  }
  return out
}

export function WhenPicker({ value, onChange, now = new Date() }: { value: Date | null; onChange: (d: Date) => void; now?: Date }) {
  const days = useMemo(() => upcomingDays(now).filter((d) => slotsFor(d, now).length), [now])
  const day = value ? days.find((d) => d.toDateString() === value.toDateString()) ?? days[0] : days[0]
  const slots = day ? slotsFor(day, now) : []
  const label = (d: Date, i: number) => (i === 0 && d.toDateString() === now.toDateString() ? 'Today' : d.toDateString() === new Date(now.getTime() + 86_400_000).toDateString() ? 'Tomorrow' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }))
  return (
    <View style={{ gap: space.sm }}>
      <Micro>Day</Micro>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {days.map((d, i) => (
          <Chip
            key={d.toISOString()}
            label={label(d, i)}
            selected={day?.toDateString() === d.toDateString()}
            onPress={() => {
              const first = slotsFor(d, now)[0]
              if (first) onChange(first)
            }}
          />
        ))}
      </ScrollView>
      <Micro style={{ marginTop: space.sm }}>Time</Micro>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {slots.map((t) => (
          <Chip key={t.toISOString()} label={t.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} selected={value?.getTime() === t.getTime()} onPress={() => onChange(t)} />
        ))}
      </ScrollView>
    </View>
  )
}
