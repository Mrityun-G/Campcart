import { useInfiniteQuery } from '@tanstack/react-query'
import { Redirect, router } from 'expo-router'
import { useState } from 'react'
import { FlatList, StyleSheet, Text, View } from 'react-native'

import { ProductRow } from '@/components/product'
import { Display, EmptyState, ErrorState, IconButton, Loading, Row, Screen, Segmented, Small, StatusPill } from '@/components/ui'
import { api, type Paged } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { count, money, relative } from '@/lib/format'
import type { MyListing } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

type Tab = 'all' | 'live' | 'review' | 'drafts' | 'sold'
const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'review', label: 'In review' },
  { value: 'drafts', label: 'Drafts' },
  { value: 'sold', label: 'Sold' },
]
const STATUS: Record<Tab, string> = {
  all: '',
  live: 'approved,reserved',
  review: 'submitted,under_review,changes_requested,rejected',
  drafts: 'draft,expired',
  sold: 'sold',
}

export default function Listings() {
  const { mode } = useAuth()
  const [tab, setTab] = useState<Tab>('all')

  const q = useInfiniteQuery({
    queryKey: ['products-mine', tab],
    queryFn: ({ pageParam }) => api<Paged<MyListing> & { counts: Record<string, number> }>('/products-mine', { query: { status: STATUS[tab], page: pageParam, page_size: 20 } }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.has_more ? last.page + 1 : undefined),
    enabled: mode !== 'buyer',
  })
  const items = q.data?.pages.flatMap((p) => p.items) ?? []
  const counts = q.data?.pages[0]?.counts ?? {}
  const total = q.data?.pages[0]?.total ?? 0

  if (mode === 'buyer') return <Redirect href="/" />

  return (
    <Screen scroll={false} padded={false}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Display size={36}>My listings</Display>
          <IconButton icon="plus-circle" label="List something new" onPress={() => router.push('/listing/new')} />
        </Row>
        <Segmented
          value={tab}
          onChange={setTab}
          options={TABS.map((t) => ({ value: t.value, label: t.label, badge: badgeFor(t.value, counts) }))}
        />
        <View style={{ height: space.md }} />
        <Small>
          {count(total)} {total === 1 ? 'listing' : 'listings'}
          {counts.approved ? ` · ${counts.approved} live` : ''}
        </Small>
      </View>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxl * 2 }}
          onEndReachedThreshold={0.4}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          refreshing={q.isRefetching && !q.isFetchingNextPage}
          onRefresh={() => q.refetch()}
          ListEmptyComponent={
            tab === 'all' ? (
              <EmptyState
                icon="package"
                title="You haven’t listed anything yet"
                body="List a textbook, a cycle or a laptop you no longer need. An admin checks each listing before it goes live."
                action="Create your first listing"
                onAction={() => router.push('/listing/new')}
              />
            ) : (
              <EmptyState icon="inbox" title="Nothing here" body="No listings with this status." />
            )
          }
          renderItem={({ item }) => (
            <View>
              <ProductRow
                p={item}
                onPress={() => router.push(`/listing/${item.id}`)}
                sub={`${money(item.selling_price)} · updated ${relative(item.updated_at)}${item.open_offers ? ` · ${item.open_offers} open offer${item.open_offers > 1 ? 's' : ''}` : ''}`}
                right={<StatusPill status={item.status} />}
              />
              {item.review_note && item.status !== 'approved' ? (
                <Text style={styles.note}>
                  <Text style={{ fontFamily: fonts.semibold }}>Admin note: </Text>
                  {item.review_note}
                </Text>
              ) : null}
            </View>
          )}
        />
      )}
    </Screen>
  )
}

function badgeFor(tab: Tab, counts: Record<string, number>): number | undefined {
  const map: Record<Tab, string[]> = { all: [], live: ['approved', 'reserved'], review: ['submitted', 'under_review', 'changes_requested', 'rejected'], drafts: ['draft', 'expired'], sold: ['sold'] }
  const n = map[tab].reduce((a, k) => a + (counts[k] ?? 0), 0)
  return n || undefined
}

const styles = StyleSheet.create({
  note: { fontFamily: fonts.regular, fontSize: 13, color: colors.warning, paddingHorizontal: space.sm, paddingBottom: space.md },
})
