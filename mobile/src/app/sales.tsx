import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Text, View } from 'react-native'

import { Body, Card, Display, EmptyState, ErrorState, Loading, Notice, Screen, Small } from '@/components/ui'
import { api, type Paged } from '@/lib/api'
import { dateTime, money } from '@/lib/format'
import type { Sale } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

type SalesPage = Paged<Sale> & { note: string; monthly: { month: string; count: number; total: number }[] }

export default function SalesScreen() {
  const q = useQuery({ queryKey: ['seller-sales'], queryFn: () => api<SalesPage>('/seller/sales', { query: { page_size: 100 } }) })
  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Display size={34}>Sales history</Display>
      <Body muted style={{ marginTop: space.sm, marginBottom: space.md }}>Completed transactions confirmed by you and the buyer.</Body>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <>
          <Card tone="ink" style={{ marginBottom: space.lg }}>
            <Small style={{ color: colors.onInk }}>Your confirmed offline sales</Small>
            <Text style={{ color: colors.onInk, fontFamily: fonts.bold, fontSize: 32, marginTop: 4 }}>{money(q.data.monthly.reduce((sum, month) => sum + month.total, 0))}</Text>
            <Small style={{ color: colors.onInk }}>Confirmed sales in the last 12 months</Small>
          </Card>
          <Notice tone="info" title="Offline settlement">{q.data.note}</Notice>
          <View style={{ marginTop: space.md }}>
            {q.data.items.length ? q.data.items.map((sale) => (
              <Card key={sale.transaction_id} onPress={() => router.push(`/transaction/${sale.transaction_id}`)} style={{ marginBottom: space.sm }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
                  <Text style={{ flex: 1, color: colors.ink, fontFamily: fonts.semibold }}>{sale.product_title}</Text>
                  <Text style={{ color: colors.ink, fontFamily: fonts.bold }}>{money(sale.amount)}</Text>
                </View>
                <Small>Buyer: {sale.buyer} · {sale.payment_method ?? 'Offline'} · {dateTime(sale.completed_at)}</Small>
              </Card>
            )) : <EmptyState icon="bar-chart-2" title="No completed sales yet" body="When both sides confirm a handover, it will appear here." />}
          </View>
        </>
      )}
    </Screen>
  )
}
