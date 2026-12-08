import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { View } from 'react-native'

import { HeartButton, ProductRow } from '@/components/product'
import { Display, EmptyState, ErrorState, Loading, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import type { ProductCard } from '@/lib/types'
import { space } from '@/theme'

export default function WishlistScreen() {
  const q = useQuery({ queryKey: ['wishlist'], queryFn: () => api<ProductCard[]>('/wishlist') })
  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Display size={34}>Wishlist</Display>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length ? (
        <View style={{ marginTop: space.md }}>
          {q.data.map((p) => <ProductRow key={p.id} p={p} right={<HeartButton id={p.id} on />} />)}
        </View>
      ) : <EmptyState icon="heart" title="Nothing saved yet" body="Tap the heart on a listing to keep it here." action="Explore listings" onAction={() => router.push('/explore')} />}
    </Screen>
  )
}
