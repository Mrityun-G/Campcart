import { useMutation, useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { MediaGallery } from '@/components/media'
import { OfferSheet } from '@/components/offer-sheet'
import { HeartButton, Price } from '@/components/product'
import { Avatar, Body, Button, Card, CtaButton, Display, ErrorState, Footer, Header, Icon, IconButton, KeyValue, Loading, Micro, Notice, Row, Screen, Small, StatusPill, useToast, VerifiedMark } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { date, humanize, money, rating, relative } from '@/lib/format'
import type { ProductDetail } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { hasRole } = useAuth()
  const toast = useToast()
  const [offering, setOffering] = useState(false)
  const q = useQuery({ queryKey: ['product', id], queryFn: () => api<ProductDetail>(`/products/${id}`) })

  const chat = useMutation({
    mutationFn: () => api<{ id: string }>('/conversations', { method: 'POST', body: { product_id: id } }),
    onSuccess: (c) => router.push(`/conversation/${c.id}`),
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  if (q.isPending) return <Screen header={<Header />}><Loading /></Screen>
  if (q.isError) return <Screen header={<Header />}><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>
  const p = q.data
  const v = p.viewer
  const owner = !!v?.is_owner
  const live = p.status === 'approved'

  const footer = owner ? (
    <Footer>
      <Row>
        <Button title="Edit listing" icon="edit-2" variant="secondary" onPress={() => router.push(`/listing/${p.id}`)} style={{ flex: 1 }} />
        <Button title="Offers" icon="tag" onPress={() => router.push({ pathname: '/deals', params: { tab: 'offers' } })} style={{ flex: 1 }} />
      </Row>
    </Footer>
  ) : (
    <Footer>
      {v?.open_offer_id ? (
        <CtaButton title="View your offer" onPress={() => router.push(`/offer/${v.open_offer_id}`)} />
      ) : v?.can_offer ? (
        <CtaButton title={p.is_negotiable ? 'Make an offer' : `Buy for ${money(p.selling_price)}`} onPress={() => setOffering(true)} />
      ) : (
        <Notice tone="neutral" title={live ? (hasRole('buyer') ? 'Offers unavailable' : 'Turn on buying in your profile to make offers') : `This item is ${p.availability}`} />
      )}
      {live || v?.conversation_id ? (
        <Button
          title={v?.conversation_id ? 'Open chat' : 'Message seller'}
          icon="message-circle"
          variant="secondary"
          onPress={() => (v?.conversation_id ? router.push(`/conversation/${v.conversation_id}`) : chat.mutateAsync().catch(() => undefined))}
          loading={chat.isPending}
        />
      ) : null}
    </Footer>
  )

  return (
    <Screen
      padded={false}
      onRefresh={() => void q.refetch()}
      refreshing={q.isRefetching}
      header={
        <Header
          title={p.category.name}
          right={
            <Row gap={0}>
              {!owner && live ? <HeartButton id={p.id} on={p.wishlisted} /> : null}
              {!owner ? <IconButton icon="flag" label="Report this listing" onPress={() => router.push({ pathname: '/report', params: { type: 'product', id: p.id, name: p.title } })} /> : null}
            </Row>
          }
        />
      }
      footer={footer}
    >
      <MediaGallery media={p.media} />
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ gap: space.sm }}>
          <Row wrap>
            <StatusPill status={p.status} label={live ? 'Available' : undefined} />
            {p.verified_listing ? <StatusPill status="verified" label="Admin-approved" /> : null}
            <StatusPill status="neutral" tone="neutral" label={humanize(p.condition)} />
          </Row>
          <Display size={34}>{p.title}</Display>
          {p.brand || p.model ? <Body muted>{[p.brand, p.model].filter(Boolean).join(' · ')}</Body> : null}
          <Row style={{ alignItems: 'flex-end', justifyContent: 'space-between' }}>
            <Price value={p.selling_price} original={p.original_price} size="lg" />
            {p.discount_pct > 0 ? <Text style={{ fontFamily: fonts.bold, color: colors.cobalt, fontSize: 15 }}>{p.discount_pct}% below original</Text> : null}
          </Row>
          <Small>{p.is_negotiable ? 'Price is negotiable' : 'Fixed price'} · listed {relative(p.listed_at)}</Small>
        </View>

        {owner && p.review_note ? (
          <Notice tone="warning" title="Note from the admins">
            {p.review_note}
          </Notice>
        ) : null}

        <Card onPress={owner ? undefined : () => router.push(`/user/${p.seller.id}`)} label={`Seller ${p.seller.full_name}`}>
          <Row gap={space.md}>
            <Avatar name={p.seller.full_name} url={p.seller.avatar_url} size={48} />
            <View style={{ flex: 1 }}>
              <Row gap={6}>
                <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: colors.ink }}>{owner ? 'You' : p.seller.full_name}</Text>
                {p.seller.verified ? <VerifiedMark /> : null}
              </Row>
              <Small>
                {[p.seller.department, p.seller.academic_year ? `Year ${p.seller.academic_year}` : null].filter(Boolean).join(' · ')}
              </Small>
              <Row gap={4} style={{ marginTop: 2 }}>
                <Icon name="star" size={13} color={colors.cobalt} />
                <Small>
                  {rating(p.seller.rating_avg, p.seller.rating_count)} · {p.seller.completed_count} completed
                </Small>
              </Row>
            </View>
            {!owner ? <Icon name="chevron-right" size={18} color={colors.ink3} /> : null}
          </Row>
        </Card>

        <View>
          <Micro>About this item</Micro>
          <Body style={{ marginTop: space.sm }} selectable>
            {p.description}
          </Body>
        </View>

        {p.known_defects ? (
          <Notice tone="warning" title="Known defects (disclosed by the seller)">
            {p.known_defects}
          </Notice>
        ) : null}

        <Card>
          <KeyValue label="Condition" value={humanize(p.condition)} />
          <KeyValue label="Bought" value={p.purchase_date ? `${date(p.purchase_date)}${p.age_months !== null ? ` · ${p.age_months} months old` : ''}` : undefined} />
          <KeyValue label="Used for" value={p.usage_duration ?? undefined} />
          <KeyValue label="Original price" value={p.original_price ? money(p.original_price) : undefined} />
          <KeyValue label="Included" value={p.included_accessories ?? undefined} />
          <KeyValue label="Warranty" value={p.warranty_info ?? undefined} />
          <KeyValue label="Why selling" value={p.reason_for_selling ?? undefined} />
          <KeyValue label="Meet-up spot" value={p.exchange_location ?? undefined} />
          <KeyValue label="Contact" value={p.contact_method === 'in_app' ? 'In-app chat only' : `In-app chat · ${humanize(p.contact_method)} after a deal`} />
          {owner ? <KeyValue label="Views" value={String(p.view_count ?? 0)} /> : null}
        </Card>

        <Pressable onPress={() => router.push('/help')} accessibilityRole="link">
          <Notice tone="info" title="Stay safe" icon="shield">
            Meet in a busy spot on campus, check the item before paying, and never pay in advance or share OTPs. Tap for more tips.
          </Notice>
        </Pressable>
      </View>

      {!owner && v?.can_offer ? (
        <OfferSheet
          visible={offering}
          onClose={() => setOffering(false)}
          productId={p.id}
          title={p.is_negotiable ? 'Make an offer' : 'Request to buy'}
          check={{ kind: 'new', asking: p.selling_price, negotiable: p.is_negotiable }}
        />
      ) : null}
    </Screen>
  )
}
