import { useMutation, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'

import { api, errorMessage } from '@/lib/api'
import { money, parseAmount, validateOffer, type OfferCheck } from '@/lib/format'
import type { Offer } from '@/lib/types'
import { space } from '@/theme'
import { Body, Button, Chip, Input, Notice, Row, Sheet, Small, useToast } from './ui'

/**
 * One sheet for every price move in a negotiation: a buyer's first offer, a seller's counter,
 * and a buyer's counter-counter. Client checks mirror the server; the server has the last word.
 */
export function OfferSheet({
  visible,
  onClose,
  check,
  productId,
  offerId,
  title,
}: {
  visible: boolean
  onClose: () => void
  check: OfferCheck
  productId?: string
  offerId?: string
  title: string
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState(check.kind === 'new' && !check.negotiable ? String(check.asking) : '')
  const [message, setMessage] = useState('')
  const [touched, setTouched] = useState(false)
  const amount = parseAmount(text)
  const problem = validateOffer(amount, check)

  const send = useMutation({
    mutationFn: () =>
      check.kind === 'new'
        ? api<Offer>('/offers', { method: 'POST', body: { product_id: productId, amount, message: message.trim() || null } })
        : api<Offer>(`/offers/${offerId}/counter`, { method: 'POST', body: { amount, message: message.trim() || null } }),
    onSuccess: (o) => {
      void qc.invalidateQueries({ queryKey: ['offers'] })
      void qc.invalidateQueries({ queryKey: ['offer', o.id] })
      void qc.invalidateQueries({ queryKey: ['product'] })
      toast(check.kind === 'new' ? 'Offer sent to the seller' : 'Counteroffer sent')
      onClose()
      setText('')
      setMessage('')
      if (check.kind === 'new') router.push(`/offer/${o.id}`)
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  const quick =
    check.kind === 'new' && check.negotiable
      ? [0.9, 0.95].map((f) => Math.round(check.asking * f)).filter((v, i, a) => v > 0 && a.indexOf(v) === i)
      : check.kind === 'seller_counter'
        ? [Math.round((check.offered + check.asking) / 2)].filter((v) => v > check.offered && v <= check.asking)
        : check.kind === 'buyer_counter' && check.counter
          ? [Math.round(check.counter * 0.95)].filter((v) => v > 0)
          : []

  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={{ gap: space.sm }}>
        <Body muted>
          Asking price <Body style={{ fontWeight: '600' }}>{money(check.asking)}</Body>
          {check.kind === 'seller_counter' ? ` · buyer offered ${money(check.offered)}` : ''}
          {check.kind === 'buyer_counter' && check.counter ? ` · seller asked ${money(check.counter)}` : ''}
        </Body>
        {quick.length ? (
          <Row wrap>
            {quick.map((v) => (
              <Chip key={v} label={money(v)} onPress={() => { setText(String(v)); setTouched(true) }} selected={amount === v} />
            ))}
            {check.kind === 'new' ? <Chip label={`Full price ${money(check.asking)}`} onPress={() => { setText(String(check.asking)); setTouched(true) }} selected={amount === check.asking} /> : null}
          </Row>
        ) : null}
        <Input
          label="Your price"
          prefix="₹"
          value={text}
          onChangeText={(v) => {
            setText(v.replace(/[^\d.]/g, ''))
            setTouched(true)
          }}
          keyboardType="decimal-pad"
          editable={!(check.kind === 'new' && !check.negotiable)}
          error={touched && problem ? problem : undefined}
          hint={check.kind === 'new' && !check.negotiable ? 'This seller set a fixed price.' : undefined}
        />
        <Input label="Message (optional)" value={message} onChangeText={setMessage} maxLength={500} multiline placeholder="e.g. Can we meet at the library tomorrow?" />
        <Notice tone="info">An offer is a promise to buy at this price if the seller accepts. You pay in person when you meet — never in advance.</Notice>
        <Button title={check.kind === 'new' ? (amount === check.asking ? 'Request to buy' : 'Send offer') : 'Send counteroffer'} onPress={() => send.mutateAsync().catch(() => undefined)} disabled={!!problem} loading={send.isPending} full />
        <Small style={{ textAlign: 'center' }}>Offers expire if not answered within the time your campus admins set.</Small>
      </View>
    </Sheet>
  )
}
