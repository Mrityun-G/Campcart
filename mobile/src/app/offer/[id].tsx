import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { OfferSheet } from '@/components/offer-sheet'
import { Avatar, Body, Button, Card, confirmAsync, CtaButton, Display, ErrorState, Footer, Header, Icon, Loading, Micro, Notice, Row, Screen, Small, StatusPill, Thumb, useToast } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { dateTime, humanize, money, relative } from '@/lib/format'
import { useIsScreenFocused } from '@/lib/hooks'
import type { Conversation, Offer } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

export default function OfferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const qc = useQueryClient()
  const toast = useToast()
  const focused = useIsScreenFocused()
  const [counter, setCounter] = useState(false)
  const q = useQuery({ queryKey: ['offer', id], queryFn: () => api<Offer>(`/offers/${id}`), refetchInterval: focused ? 20_000 : false })

  const act = useMutation({
    mutationFn: (action: 'accept' | 'reject' | 'withdraw') => api<Offer>(`/offers/${id}/${action}`, { method: 'POST', body: action === 'withdraw' ? undefined : {} }),
    onSuccess: (o, action) => {
      qc.setQueryData(['offer', id], o)
      void qc.invalidateQueries({ queryKey: ['offers'] })
      void qc.invalidateQueries({ queryKey: ['product'] })
      void qc.invalidateQueries({ queryKey: ['transactions'] })
      void qc.invalidateQueries({ queryKey: ['seller'] })
      toast(action === 'accept' ? 'Deal agreed — the item is reserved' : action === 'reject' ? 'Offer declined' : 'Offer withdrawn')
      if (action === 'accept' && o.transaction_id) router.replace(`/transaction/${o.transaction_id}`)
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  const chat = useMutation({
    mutationFn: async (o: Offer) => {
      if (o.viewer_role === 'buyer') return (await api<{ id: string }>('/conversations', { method: 'POST', body: { product_id: o.product.id } })).id
      const list = await api<Conversation[]>('/conversations')
      const c = list.find((x) => x.product.id === o.product.id && x.other.id === o.buyer.id)
      if (!c) throw new Error('no_conversation')
      return c.id
    },
    onSuccess: (cid) => router.push(`/conversation/${cid}`),
    onError: (e) => toast(e instanceof Error && e.message === 'no_conversation' ? 'The buyer hasn’t started a chat yet. Reply with an offer or accept it.' : errorMessage(e), e instanceof Error && e.message === 'no_conversation' ? 'info' : 'error'),
  })

  if (q.isPending) return <Screen header={<Header title="Offer" />}><Loading /></Screen>
  if (q.isError) return <Screen header={<Header title="Offer" />}><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>
  const o = q.data
  const me = o.viewer_role
  const other = me === 'buyer' ? o.seller : o.buyer
  const open = o.status === 'pending' || o.status === 'countered'
  const myTurn = open && o.awaiting === me
  const youAsked = me === 'buyer' ? o.offered_amount : o.counter_amount
  const onTable = o.status === 'countered' ? o.counter_amount : o.offered_amount

  async function confirm(action: 'accept' | 'reject' | 'withdraw') {
    const copy = {
      accept: [`Accept ${money(onTable)}?`, `This creates a deal with ${other.full_name} and reserves “${o.product.title}”. You then agree a time and place to meet.`, 'Accept'],
      reject: ['Decline this offer?', `${other.full_name} will be told you declined. This closes the negotiation.`, 'Decline'],
      withdraw: ['Withdraw your offer?', 'The seller will no longer be able to accept it.', 'Withdraw'],
    }[action]
    if (await confirmAsync(copy[0], copy[1], copy[2], action !== 'accept')) await act.mutateAsync(action).catch(() => undefined)
  }

  return (
    <Screen
      header={<Header title="Offer" right={<Button title="Chat" size="sm" variant="ghost" icon="message-circle" onPress={() => chat.mutateAsync(o).catch(() => undefined)} />} />}
      onRefresh={() => void q.refetch()}
      refreshing={q.isRefetching}
      footer={
        myTurn || (open && o.can.withdraw) || o.transaction_id ? (
          <Footer>
            {o.transaction_id ? <CtaButton title="Go to deal" onPress={() => router.push(`/transaction/${o.transaction_id}`)} /> : null}
            {myTurn && o.can.accept ? <CtaButton title={`Accept ${money(onTable)}`} onPress={() => confirm('accept')} /> : null}
            {myTurn ? (
              <Row>
                {o.can.counter ? <Button title="Counter" variant="secondary" icon="repeat" onPress={() => setCounter(true)} style={{ flex: 1 }} /> : null}
                {o.can.reject ? <Button title="Decline" variant="danger" onPress={() => confirm('reject')} style={{ flex: 1 }} /> : null}
              </Row>
            ) : null}
            {!myTurn && open && o.can.withdraw ? <Button title="Withdraw offer" variant="danger" onPress={() => confirm('withdraw')} /> : null}
          </Footer>
        ) : undefined
      }
    >
      <Card onPress={() => router.push(`/product/${o.product.id}`)} label={o.product.title}>
        <Row gap={space.md}>
          <Thumb url={o.product.thumb_url} size={64} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }} numberOfLines={2}>
              {o.product.title}
            </Text>
            <Small>Asking {money(o.asking_price)}</Small>
          </View>
          <Icon name="chevron-right" size={18} color={colors.ink3} />
        </Row>
      </Card>

      <View style={{ alignItems: 'center', marginVertical: space.xl, gap: space.sm }}>
        <StatusPill status={o.status} label={open ? (myTurn ? 'Your move' : `Waiting for ${o.awaiting}`) : undefined} />
        <Micro>{o.status === 'accepted' || o.status === 'completed' ? 'Agreed price' : o.status === 'countered' ? 'Seller’s counteroffer' : 'Offer on the table'}</Micro>
        <Display size={56} style={{ fontVariant: ['tabular-nums'] }}>
          {money(o.agreed_amount ?? onTable)}
        </Display>
        <Small>
          Round {o.round} · {o.status === 'pending' || o.status === 'countered' ? `expires ${relative(o.expires_at)}` : humanize(o.status)}
        </Small>
      </View>

      {open && !myTurn ? (
        <Notice tone="info" title={`Waiting for ${other.full_name.split(' ')[0]}`}>
          {`You ${me === 'buyer' ? 'offered' : 'countered with'} ${money(youAsked)}. They can accept, decline or counter. We'll notify you.`}
        </Notice>
      ) : null}
      {o.closed_reason ? <Notice tone="neutral" title={o.closed_reason} /> : null}

      <Card style={{ marginTop: space.lg }}>
        <Row gap={space.md}>
          <Avatar name={other.full_name} url={other.avatar_url} />
          <View style={{ flex: 1 }}>
            <Micro>{me === 'buyer' ? 'Seller' : 'Buyer'}</Micro>
            <Body style={{ fontFamily: fonts.semibold }}>{other.full_name}</Body>
          </View>
          <Button title="Profile" size="sm" variant="ghost" onPress={() => router.push(`/user/${other.id}`)} />
        </Row>
      </Card>

      <Micro style={{ marginTop: space.xl, marginBottom: space.md }}>Negotiation</Micro>
      <View style={{ gap: space.md }}>
        {(o.history ?? []).map((h, i, arr) => {
          const mine = h.actor_role === me
          return (
            <Row key={h.id} gap={space.md} style={{ alignItems: 'flex-start' }}>
              <View style={{ alignItems: 'center' }}>
                <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: mine ? colors.cobalt : colors.ink, marginTop: 4 }} />
                {i < arr.length - 1 ? <View style={{ width: 2, flex: 1, minHeight: 28, backgroundColor: colors.line, marginTop: 4 }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: space.sm }}>
                <Body>
                  <Text style={{ fontFamily: fonts.semibold }}>{h.actor_role === 'system' ? 'CampCart' : mine ? 'You' : other.full_name.split(' ')[0]}</Text> {humanize(h.action).toLowerCase()}
                  {h.amount !== null ? <Text style={{ fontFamily: fonts.semibold }}> {money(h.amount)}</Text> : null}
                </Body>
                {h.note ? <Body muted>“{h.note}”</Body> : null}
                <Small>{dateTime(h.created_at)}</Small>
              </View>
            </Row>
          )
        })}
      </View>

      {myTurn && o.can.counter ? (
        <OfferSheet
          visible={counter}
          onClose={() => setCounter(false)}
          offerId={o.id}
          title="Counteroffer"
          check={me === 'seller' ? { kind: 'seller_counter', asking: o.asking_price, offered: o.offered_amount } : { kind: 'buyer_counter', asking: o.asking_price, counter: o.counter_amount }}
        />
      ) : null}
    </Screen>
  )
}
