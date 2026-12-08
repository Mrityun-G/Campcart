import { useQuery } from '@tanstack/react-query'
import { Redirect, router } from 'expo-router'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'

import { ProductCard } from '@/components/product'
import { Avatar, Body, Card, Display, EmptyState, ErrorState, Icon, IconButton, Loading, Micro, Row, Screen, SectionHeader, Small, VerifiedMark, type IconName } from '@/components/ui'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { rating } from '@/lib/format'
import { useNotificationBadge } from '@/lib/hooks'
import type { HomeFeed, ProductCard as Card_, MatchCard } from '@/lib/types'
import { colors, fonts, radius, space } from '@/theme'

const CARD_W = 164

export default function Home() {
  const { me, mode } = useAuth()
  const feed = useQuery({ queryKey: ['feed'], queryFn: () => api<HomeFeed>('/feed/home'), enabled: mode === 'buyer' })
  const bell = useNotificationBadge()
  if (mode === 'seller') return <Redirect href="/seller" />
  const f = feed.data
  const nothing = f && !f.recent.length && !f.trending.length

  return (
    <Screen onRefresh={() => void feed.refetch()} refreshing={feed.isRefetching} padded={false}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Micro>{me?.university.short_name ?? me?.university.name}</Micro>
            <Text style={styles.hello} numberOfLines={1}>
              Hi, {me?.full_name.split(' ')[0]}
            </Text>
          </View>
          <IconButton icon="heart" label="Wishlist" onPress={() => router.push('/wishlist')} />
          <IconButton icon="bell" label="Notifications" badge={bell.data?.unread} onPress={() => router.push('/notifications')} />
        </Row>
        <Pressable onPress={() => router.push({ pathname: '/explore', params: { focus: '1' } })} accessibilityRole="search" accessibilityLabel="Search CampCart" style={styles.search}>
          <Icon name="search" size={18} color={colors.ink2} />
          <Text style={styles.searchText}>Search books, laptops, cycles…</Text>
        </Pressable>
      </View>

      {feed.isPending ? <Loading /> : feed.isError ? <ErrorState error={feed.error} onRetry={() => feed.refetch()} /> : null}

      {f ? (
        <>
          <View style={{ paddingHorizontal: space.lg, marginTop: space.lg }}>
            <Card tone="cobalt" onPress={() => router.push('/preferences')} label="Your wishes and matches" style={{ padding: space.xl }}>
              <Micro color={colors.white}>{f.has_preferences ? 'Your matches' : 'Looking for something?'}</Micro>
              <Display size={32} color={colors.white} style={{ marginTop: 6 }}>
                {f.has_preferences ? (f.near_budget.length ? `${f.near_budget.length} near your budget` : 'No matches yet') : 'Tell us your budget'}
              </Display>
              <Row style={{ marginTop: space.md, justifyContent: 'space-between' }}>
                <Body style={{ color: colors.white, flex: 1 }}>
                  {f.has_preferences ? 'We notify you when a listing fits your wish.' : 'Save a wish and we’ll match listings within — or just above — your budget.'}
                </Body>
                <View style={styles.disc}>
                  <Icon name="arrow-right" size={18} color={colors.cobalt} />
                </View>
              </Row>
            </Card>
          </View>

          <FlatList
            horizontal
            data={f.categories}
            keyExtractor={(c) => c.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.sm, paddingTop: space.lg }}
            renderItem={({ item }) => (
              <Pressable onPress={() => router.push({ pathname: '/explore', params: { category: item.slug } })} accessibilityRole="button" style={({ pressed }) => [styles.cat, pressed && { backgroundColor: colors.sunken }]}>
                <View style={styles.catIcon}>
                  <Icon name={(item.icon as IconName) ?? 'grid'} size={18} color={colors.ink} />
                </View>
                <Text style={styles.catText} numberOfLines={2}>
                  {item.name}
                </Text>
              </Pressable>
            )}
          />

          {nothing ? (
            <EmptyState icon="package" title="Nothing listed yet" body="No approved listings at your university right now. Check back soon — or switch to seller mode and list something." />
          ) : null}
          <Shelf title="Near your budget" items={f.near_budget} matches onMore={() => router.push('/preferences')} />
          <Shelf title="Fresh on campus" items={f.recent} onMore={() => router.push({ pathname: '/explore', params: { sort: 'newest' } })} />
          <Shelf title="Trending this week" items={f.trending} />
          <Shelf title="Best deals" items={f.deals} onMore={() => router.push({ pathname: '/explore', params: { sort: 'discount' } })} />
          <Shelf title="For you" items={f.recommended} />

          {f.verified_sellers.length ? (
            <>
              <View style={{ paddingHorizontal: space.lg }}>
                <SectionHeader title="Verified sellers" />
              </View>
              <FlatList
                horizontal
                data={f.verified_sellers}
                keyExtractor={(s) => s.id}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}
                renderItem={({ item }) => (
                  <Pressable onPress={() => router.push(`/user/${item.id}`)} accessibilityRole="button" accessibilityLabel={`${item.full_name}, ${rating(item.rating_avg, item.rating_count)}`} style={styles.seller}>
                    <Avatar name={item.full_name} url={item.avatar_url} size={52} />
                    <Row gap={4} style={{ marginTop: 8 }}>
                      <Text style={styles.sellerName} numberOfLines={1}>
                        {item.full_name.split(' ')[0]}
                      </Text>
                      <VerifiedMark size={10} />
                    </Row>
                    <Small>{item.completed_count ? `${item.completed_count} sold` : item.department ?? ''}</Small>
                  </Pressable>
                )}
              />
            </>
          ) : null}
        </>
      ) : null}
    </Screen>
  )
}

function Shelf({ title, items, onMore, matches }: { title: string; items: (Card_ | MatchCard)[]; onMore?: () => void; matches?: boolean }) {
  if (!items.length) return null
  return (
    <>
      <View style={{ paddingHorizontal: space.lg }}>
        <SectionHeader title={title} action={onMore ? 'See all' : undefined} onAction={onMore} />
      </View>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(p) => p.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}
        renderItem={({ item }) => <ProductCard p={item} width={CARD_W} match={matches ? (item as MatchCard).match : undefined} />}
      />
    </>
  )
}

const styles = StyleSheet.create({
  hello: { fontFamily: fonts.display, fontSize: 30, color: colors.ink, textTransform: 'uppercase', marginTop: 2 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.surface, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, paddingHorizontal: space.lg, minHeight: 50, marginTop: space.md },
  searchText: { fontFamily: fonts.regular, fontSize: 15, color: colors.ink3 },
  disc: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', marginLeft: space.md },
  cat: { width: 84, alignItems: 'center', gap: 6, paddingVertical: space.sm, borderRadius: radius.md },
  catIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  catText: { fontFamily: fonts.medium, fontSize: 12, color: colors.ink, textAlign: 'center' },
  seller: { width: 88, alignItems: 'center' },
  sellerName: { fontFamily: fonts.semibold, fontSize: 13, color: colors.ink, maxWidth: 66 },
})
