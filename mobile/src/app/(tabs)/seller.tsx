import { useQuery } from '@tanstack/react-query'
import { Redirect, router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'

import { Body, Card, CtaButton, Display, ErrorState, Icon, IconButton, Loading, Micro, Row, Screen, SectionHeader, Small, Stat, StatusPill } from '@/components/ui'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { count, money } from '@/lib/format'
import { useAppConfig, useNotificationBadge } from '@/lib/hooks'
import type { SellerOverview } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

export default function SellerHome() {
  const { mode, me, hasRole } = useAuth()
  const bell = useNotificationBadge()
  const config = useAppConfig()
  const q = useQuery({ queryKey: ['seller', 'overview'], queryFn: () => api<SellerOverview>('/seller/overview'), enabled: mode === 'seller' })
  if (mode === 'buyer') return <Redirect href="/" />

  if (!hasRole('seller'))
    return (
      <Screen>
        <Display size={40}>Selling is off</Display>
        <Body muted style={{ marginVertical: space.md }}>
          Turn on the seller role in your profile to list items and respond to offers.
        </Body>
        <CtaButton title="Turn on selling" onPress={() => router.push('/settings')} />
      </Screen>
    )

  const o = q.data
  const needsAttention = (o?.awaiting_approval ?? 0) + (o?.offers_awaiting_response ?? 0) + (o?.rejected ?? 0)

  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching} padded={false}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Micro>Seller mode</Micro>
            <Text style={styles.hello} numberOfLines={1}>
              {me?.full_name.split(' ')[0]}’s shop
            </Text>
          </View>
          <IconButton icon="bell" label="Notifications" badge={bell.data?.unread} onPress={() => router.push('/notifications')} />
        </Row>
      </View>

      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : null}

      {o ? (
        <View style={{ padding: space.lg, gap: space.lg }}>
          <Row wrap gap={space.sm}>
            <Stat label="Live listings" value={count(o.active)} onPress={() => router.push({ pathname: '/listings', params: { status: 'approved' } })} />
            <Stat label="Offers to answer" value={count(o.offers_awaiting_response)} tone="cobalt" onPress={() => router.push({ pathname: '/deals', params: { tab: 'offers', status: 'open' } })} />
          </Row>
          <Row wrap gap={space.sm}>
            <Stat label="Sold" value={count(o.completed_sales)} sub={money(o.total_sale_value)} onPress={() => router.push('/sales')} />
            <Stat label="In progress" value={count(o.confirmed_deals)} onPress={() => router.push({ pathname: '/deals', params: { tab: 'deals' } })} />
          </Row>

          {needsAttention > 0 ? (
            <Card tone="ink">
              <Micro color={colors.onInk}>Needs your attention</Micro>
              <Display size={30} color={colors.onInk} style={{ marginTop: 6 }}>
                {needsAttention} {needsAttention === 1 ? 'thing' : 'things'}
              </Display>
              <Body style={{ color: colors.onInk, marginTop: 6 }}>
                {(o.offers_awaiting_response ? `${o.offers_awaiting_response} offer${o.offers_awaiting_response > 1 ? 's' : ''} waiting for your reply. ` : '')}
                {(o.awaiting_approval ? `${o.awaiting_approval} listing${o.awaiting_approval > 1 ? 's' : ''} with the admins. ` : '')}
                {(o.rejected ? `${o.rejected} listing${o.rejected > 1 ? 's need' : ' needs'} changes.` : '')}
              </Body>
            </Card>
          ) : null}

          <CtaButton title="List something new" onPress={() => router.push('/listing/new')} />

          <View style={{ marginTop: space.sm }}>
            <SectionHeader title="Your listings" action="Manage" onAction={() => router.push('/listings')} />
            <Card>
              {Object.entries(o.by_status).length === 0 ? (
                <Body muted>You haven’t listed anything yet.</Body>
              ) : (
                Object.entries(o.by_status).map(([k, v]) => (
                  <Row key={k} style={{ justifyContent: 'space-between', paddingVertical: 8 }}>
                    <StatusPill status={k} label={`${label(k)} · ${v}`} />
                    <Icon name="chevron-right" size={16} color={colors.ink3} />
                  </Row>
                ))
              )}
            </Card>
          </View>

          <View>
            <SectionHeader title="Earnings" action="Details" onAction={() => router.push('/sales')} />
            <Card>
              <Micro>Total confirmed</Micro>
              <Text style={styles.amount}>{money(o.total_sale_value)}</Text>
              <Small>
                From {count(o.completed_sales)} completed sale{o.completed_sales === 1 ? '' : 's'} · settled offline between you and the buyer
              </Small>
            </Card>
          </View>

          {config.data ? (
            <Small style={{ textAlign: 'center' }}>
              Listings need at least {config.data.listing_min_images} photos · up to {config.data.listing_max_images} photos and {config.data.listing_max_videos} videos
            </Small>
          ) : null}
        </View>
      ) : null}
    </Screen>
  )
}

function label(status: string): string {
  return (
    {
      draft: 'Drafts',
      submitted: 'With admins',
      under_review: 'In review',
      approved: 'Live',
      rejected: 'Rejected',
      changes_requested: 'Needs changes',
      suspended: 'Suspended',
      reserved: 'Reserved',
      sold: 'Sold',
      expired: 'Expired',
      archived: 'Archived',
    }[status] ?? status
  )
}

const styles = StyleSheet.create({
  hello: { fontFamily: fonts.display, fontSize: 30, color: colors.ink, textTransform: 'uppercase', marginTop: 2 },
  amount: { fontFamily: fonts.bold, fontSize: 30, color: colors.ink, marginVertical: 4, fontVariant: ['tabular-nums'] },
})
