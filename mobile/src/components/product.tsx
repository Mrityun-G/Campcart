import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { api, errorMessage, mediaUrl } from '@/lib/api'
import { humanize, money, rating } from '@/lib/format'
import type { MatchCard, ProductCard as Card } from '@/lib/types'
import { colors, fonts, radius, space } from '@/theme'
import { Icon, Row, StatusPill, Thumb, useToast, VerifiedMark } from './ui'

export function Price({ value, original, size = 'md' }: { value: number; original?: number | null; size?: 'sm' | 'md' | 'lg' }) {
  const fs = { sm: 15, md: 17, lg: 28 }[size]
  return (
    <Row gap={6} style={{ alignItems: 'baseline' }}>
      <Text style={{ fontFamily: fonts.bold, fontSize: fs, color: colors.ink, fontVariant: ['tabular-nums'] }}>{money(value)}</Text>
      {original && original > value ? (
        <Text style={{ fontFamily: fonts.regular, fontSize: fs * 0.72, color: colors.ink3, textDecorationLine: 'line-through' }} accessibilityLabel={`was ${money(original)}`}>
          {money(original)}
        </Text>
      ) : null}
    </Row>
  )
}

export function useWishlist() {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => api<{ wishlisted: boolean }>(`/wishlist/${id}`, { method: on ? 'PUT' : 'DELETE' }),
    onSuccess: (r) => {
      toast(r.wishlisted ? 'Saved to your wishlist' : 'Removed from your wishlist', 'info')
      void qc.invalidateQueries({ queryKey: ['feed'] })
      void qc.invalidateQueries({ queryKey: ['products'] })
      void qc.invalidateQueries({ queryKey: ['wishlist'] })
      void qc.invalidateQueries({ queryKey: ['product'] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
}

export function HeartButton({ id, on, light }: { id: string; on: boolean; light?: boolean }) {
  const wl = useWishlist()
  const active = wl.isPending ? !on : on
  return (
    <Pressable
      onPress={() => wl.mutate({ id, on: !on })}
      disabled={wl.isPending}
      accessibilityRole="button"
      accessibilityLabel={on ? 'Remove from wishlist' : 'Save to wishlist'}
      accessibilityState={{ selected: on }}
      hitSlop={8}
      style={[styles.heart, light && { backgroundColor: 'rgba(251,250,247,0.92)' }]}
    >
      <Icon name="heart" size={16} color={active ? colors.cobalt : colors.ink} style={active ? { textShadowColor: colors.cobalt, textShadowRadius: 0.5 } : undefined} />
      {active ? <View style={styles.heartFill} /> : null}
    </Pressable>
  )
}

/** Grid card used on Home / Explore. */
export function ProductCard({ p, width, match }: { p: Card; width: number; match?: MatchCard['match'] }) {
  const src = mediaUrl(p.thumb_url)
  return (
    <Pressable
      onPress={() => router.push(`/product/${p.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${p.title}, ${money(p.selling_price)}, ${humanize(p.condition)}`}
      style={({ pressed }) => [{ width }, pressed && { opacity: 0.85 }]}
    >
      <View style={[styles.imgWrap, { width, height: width * 1.1 }]}>
        {src ? <Image source={{ uri: src }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} /> : <Icon name="image" size={28} color={colors.ink3} />}
        {p.discount_pct >= 10 ? (
          <View style={styles.discount}>
            <Text style={styles.discountText}>-{p.discount_pct}%</Text>
          </View>
        ) : null}
        {p.status === 'approved' ? (
          <View style={{ position: 'absolute', top: 8, right: 8 }}>
            <HeartButton id={p.id} on={p.wishlisted} light />
          </View>
        ) : (
          <View style={{ position: 'absolute', bottom: 8, left: 8 }}>
            <StatusPill status={p.status} />
          </View>
        )}
      </View>
      <View style={{ paddingTop: space.sm, gap: 2 }}>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {p.title}
        </Text>
        <Price value={p.selling_price} original={p.original_price} size="sm" />
        <Row gap={4}>
          {p.seller.verified ? <VerifiedMark size={10} /> : null}
          <Text style={styles.meta} numberOfLines={1}>
            {humanize(p.condition)} · {p.seller.full_name.split(' ')[0]}
          </Text>
        </Row>
        {match ? <MatchBadge match={match} /> : null}
      </View>
    </Pressable>
  )
}

export function MatchBadge({ match }: { match: MatchCard['match'] }) {
  const within = match.budget_fit === 'within_budget'
  const over = match.price_difference !== null && match.price_difference > 0 ? match.price_difference : null
  const label = within ? 'Within your budget' : over ? `${money(over)} over · negotiable` : 'Just above budget · negotiable'
  return (
    <View style={[styles.match, within && { backgroundColor: colors.cobaltSoft }]}>
      <Icon name="target" size={11} color={colors.cobalt} />
      <Text style={styles.matchText}>{label}</Text>
    </View>
  )
}

/** Row used in lists (wishlist, my listings, search results on small screens). */
export function ProductRow({ p, onPress, right, sub }: { p: Pick<Card, 'id' | 'title' | 'selling_price' | 'status' | 'thumb_url'> & Partial<Card>; onPress?: () => void; right?: ReactNode; sub?: string }) {
  return (
    <Pressable
      onPress={onPress ?? (() => router.push(`/product/${p.id}`))}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.sunken }]}
    >
      <Thumb url={p.thumb_url} size={68} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {p.title}
        </Text>
        <Price value={p.selling_price} size="sm" />
        {sub ? <Text style={styles.meta}>{sub}</Text> : p.seller ? <Text style={styles.meta}>{p.seller.full_name} · {rating(p.seller.rating_avg, p.seller.rating_count)}</Text> : null}
      </View>
      {right ?? <StatusPill status={p.status} />}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  imgWrap: { borderRadius: radius.md, backgroundColor: colors.sunken, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  discount: { position: 'absolute', top: 8, left: 8, backgroundColor: colors.cobalt, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 },
  discountText: { color: colors.white, fontFamily: fonts.bold, fontSize: 11 },
  heart: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  heartFill: { position: 'absolute', bottom: 7, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.cobalt },
  cardTitle: { fontFamily: fonts.medium, fontSize: 14, color: colors.ink, lineHeight: 19 },
  meta: { fontFamily: fonts.regular, fontSize: 12, color: colors.ink3 },
  match: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: radius.pill, backgroundColor: colors.sunken, paddingHorizontal: 8, paddingVertical: 3, marginTop: 2 },
  matchText: { fontFamily: fonts.semibold, fontSize: 11, color: colors.cobalt },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
})
