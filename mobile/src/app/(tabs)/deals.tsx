import { useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { Body, Card, Display, EmptyState, ErrorState, Loading, Screen, Segmented, Small, StatusPill, Thumb } from '@/components/ui'
import { api, type Paged } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime, money } from '@/lib/format'
import type { Offer, Transaction } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

type Tab = 'offers' | 'transactions'
type OfferPage = Paged<Offer> & { awaiting_your_response: number }

export default function DealsScreen() {
  const params = useLocalSearchParams<{ tab?: Tab }>()
  return <DealsContent key={params.tab ?? 'default'} initialTab={params.tab ?? 'offers'} />
}

function DealsContent({ initialTab }: { initialTab: Tab }) {
  const { mode } = useAuth()
  const [tab, setTab] = useState<Tab>(initialTab)
  const offers = useQuery({ queryKey: ['offers', mode], queryFn: () => api<OfferPage>('/offers', { query: { role: mode, page_size: 100 } }) })
  const transactions = useQuery({ queryKey: ['transactions', mode], queryFn: () => api<Paged<Transaction>>('/transactions', { query: { role: mode, status: 'all', page_size: 100 } }) })
  const q = tab === 'offers' ? offers : transactions

  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Display size={34}>Deals</Display>
      <View style={{ marginVertical: space.md }}>
        <Segmented value={tab} onChange={setTab} options={[
          { value: 'offers', label: 'Offers', badge: offers.data?.awaiting_your_response },
          { value: 'transactions', label: 'Transactions' },
        ]} />
      </View>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : tab === 'offers' ? (
        offers.data?.items.length ? offers.data.items.map((o) => {
          const other = o.viewer_role === 'buyer' ? o.seller : o.buyer
          return (
            <Card key={o.id} onPress={() => router.push(`/offer/${o.id}`)} style={{ marginBottom: space.sm }} label={`Offer for ${o.product.title}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                <Thumb url={o.product.thumb_url} size={60} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }} numberOfLines={2}>{o.product.title}</Text>
                  <Body>{money(o.current_amount)} · {o.viewer_role === 'buyer' ? 'from' : 'for'} {other.full_name.split(' ')[0]}</Body>
                  <Small>Updated {dateTime(o.updated_at)}</Small>
                </View>
                <StatusPill status={o.status} label={o.awaiting === o.viewer_role ? 'Your turn' : undefined} />
              </View>
            </Card>
          )
        }) : <EmptyState icon="tag" title="No offers yet" body={mode === 'buyer' ? 'When you make an offer, you can negotiate here.' : 'Buyer offers on your listings will appear here.'} />
      ) : transactions.data?.items.length ? transactions.data.items.map((t) => {
        const other = t.viewer_role === 'buyer' ? t.seller : t.buyer
        return (
          <Card key={t.id} onPress={() => router.push(`/transaction/${t.id}`)} style={{ marginBottom: space.sm }} label={`Deal for ${t.product.title}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Thumb url={t.product.thumb_url} size={60} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }} numberOfLines={2}>{t.product.title}</Text>
                <Body>{money(t.agreed_amount)} · with {other.full_name.split(' ')[0]}</Body>
                <Small>{t.updated_at ? `Updated ${dateTime(t.updated_at)}` : ''}</Small>
              </View>
              <StatusPill status={t.status} />
            </View>
          </Card>
        )
      }) : <EmptyState icon="repeat" title="No transactions yet" body="Once both sides accept the same amount, the deal and exchange checklist will appear here." />}
    </Screen>
  )
}
