/**
 * A deal between two students, from agreed price to completion. Completion needs BOTH the seller's
 * handover confirmation and the buyer's receipt confirmation (enforced by the server).
 * Payment happens offline; CampCart records what both students confirm and never processes money.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { WhenPicker } from '@/components/when-picker'
import { Body, Button, Card, Chip, confirmAsync, CtaButton, Display, ErrorState, Header, Icon, Input, KeyValue, Loading, Micro, Notice, Picker, Row, Screen, Sheet, Small, StatusPill, Thumb, useToast } from '@/components/ui'
import { api, errorMessage, mediaUrl, upload } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { dateTime, humanize, money } from '@/lib/format'
import { useAppConfig, useIsScreenFocused } from '@/lib/hooks'
import { pickDocument, pickFromLibrary, PermissionDenied, takePhoto } from '@/lib/pick'
import { DISPUTE_REASONS, type Conversation, type PaymentMethod, type Transaction } from '@/lib/types'
import { stepIndex } from '@/lib/deal'
import { exchangeTimeError } from '@/lib/validation'
import { colors, fonts, radius, space } from '@/theme'

type Evidence = { id: string; url: string | null; mime_type: string; note: string | null; mine: boolean; created_at: string }

const STEPS = [
  { key: 'agreed', label: 'Price agreed' },
  { key: 'planned', label: 'Meet-up planned' },
  { key: 'confirmed', label: 'Both confirmed plan' },
  { key: 'exchanged', label: 'Item exchanged' },
  { key: 'done', label: 'Deal complete' },
] as const

const PAY_LABEL: Record<PaymentMethod, string> = { cash: 'Cash in person', upi: 'UPI (check your own app)', other_offline: 'Other, in person' }

export default function TransactionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { me } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const focused = useIsScreenFocused()
  const config = useAppConfig()
  const [sheet, setSheet] = useState<'plan' | 'cancel' | 'dispute' | 'review' | null>(null)
  const q = useQuery({ queryKey: ['transaction', id], queryFn: () => api<Transaction>(`/transactions/${id}`), refetchInterval: focused ? 20_000 : false })
  const evidence = useQuery({ queryKey: ['transaction', id, 'evidence'], queryFn: () => api<Evidence[]>(`/transactions/${id}/evidence`) })

  const refresh = (t: Transaction) => {
    qc.setQueryData(['transaction', id], t)
    void qc.invalidateQueries({ queryKey: ['transactions'] })
    void qc.invalidateQueries({ queryKey: ['seller'] })
    void qc.invalidateQueries({ queryKey: ['offers'] })
  }
  const post = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<Transaction>(`/transactions/${id}/${path}`, { method: 'POST', body }),
    onSuccess: (t) => refresh(t),
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  const chat = useMutation({
    mutationFn: async (t: Transaction) => {
      if (t.viewer_role === 'buyer') return (await api<{ id: string }>('/conversations', { method: 'POST', body: { product_id: t.product.id } })).id
      const c = (await api<Conversation[]>('/conversations')).find((x) => x.product.id === t.product.id && x.other.id === t.buyer.id)
      if (!c) throw new Error('Chat not found')
      return c.id
    },
    onSuccess: (cid) => router.push(`/conversation/${cid}`),
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  if (q.isPending) return <Screen header={<Header title="Deal" />}><Loading /></Screen>
  if (q.isError) return <Screen header={<Header title="Deal" />}><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>
  const t = q.data
  const seller = t.viewer_role === 'seller'
  const other = seller ? t.buyer : t.seller
  const step = stepIndex(t)
  const proposedByMe = t.exchange.proposed_by === me?.id
  const myConfirm = seller ? t.seller_confirmed_at : t.buyer_confirmed_at
  const theirConfirm = seller ? t.buyer_confirmed_at : t.seller_confirmed_at
  const closed = t.status === 'cancelled' || t.status === 'completed' || t.status === 'refunded'

  async function confirmMySide() {
    const ok = await confirmAsync(
      seller ? 'Confirm handover?' : 'Confirm you received it?',
      seller
        ? `Confirm only after you handed “${t.product.title}” to ${other.full_name} and were paid ${money(t.agreed_amount)}. This can’t be undone.`
        : `Confirm only after you checked “${t.product.title}” and paid ${money(t.agreed_amount)}. This can’t be undone. If something is wrong, open a dispute instead.`,
      'Confirm',
    )
    if (ok) await post.mutateAsync({ path: seller ? 'confirm-handover' : 'confirm-receipt' }).then((r) => toast(r.status === 'completed' ? 'Deal complete! Leave a rating.' : `Confirmed. Waiting for ${other.full_name.split(' ')[0]}.`)).catch(() => undefined)
  }

  async function addEvidence(source: 'camera' | 'library' | 'pdf') {
    try {
      const file = source === 'camera' ? await takePhoto() : source === 'library' ? (await pickFromLibrary())[0] : await pickDocument()
      if (!file) return
      await upload(`/transactions/${id}/evidence`, file)
      toast('Evidence added — only you, the other student and admins can see it')
      void evidence.refetch()
      void q.refetch()
    } catch (e) {
      toast(e instanceof PermissionDenied ? e.message : errorMessage(e), 'error')
    }
  }

  return (
    <Screen
      header={<Header title="Deal" right={<Button title="Chat" size="sm" variant="ghost" icon="message-circle" onPress={() => chat.mutateAsync(t).catch(() => undefined)} />} />}
      onRefresh={() => void q.refetch()}
      refreshing={q.isRefetching}
    >
      <Card onPress={() => router.push(`/product/${t.product.id}`)} label={t.product.title}>
        <Row gap={space.md}>
          <Thumb url={t.product.thumb_url} size={60} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.ink }} numberOfLines={2}>
              {t.product.title}
            </Text>
            <Small>
              {seller ? 'Selling to' : 'Buying from'} {other.full_name}
            </Small>
          </View>
        </Row>
      </Card>

      <View style={{ alignItems: 'center', marginVertical: space.xl, gap: 6 }}>
        <StatusPill status={t.status} />
        <Micro>Agreed price</Micro>
        <Display size={56}>{money(t.agreed_amount)}</Display>
      </View>

      {/* Progress */}
      <Card>
        {STEPS.map((s, i) => {
          const done = t.status !== 'cancelled' && i <= step
          return (
            <Row key={s.key} gap={space.md} style={{ paddingVertical: 6 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? colors.cobalt : colors.sunken }}>
                {done ? <Icon name="check" size={13} color={colors.white} /> : <Text style={{ fontFamily: fonts.semibold, fontSize: 11, color: colors.ink3 }}>{i + 1}</Text>}
              </View>
              <Body style={[{ flex: 1 }, !done && { color: colors.ink3 }]}>{s.label}</Body>
              {i === 3 && t.status !== 'completed' ? (
                <Small>
                  {t.seller_confirmed_at ? 'Seller ✓' : 'Seller …'} · {t.buyer_confirmed_at ? 'Buyer ✓' : 'Buyer …'}
                </Small>
              ) : null}
            </Row>
          )
        })}
      </Card>

      {t.status === 'cancelled' ? (
        <View style={{ marginTop: space.lg }}>
          <Notice tone="neutral" title="Deal cancelled">
            {t.cancellation_reason ?? undefined}
          </Notice>
        </View>
      ) : null}
      {t.status === 'disputed' || t.dispute_status === 'open' ? (
        <View style={{ marginTop: space.lg }}>
          <Notice tone="danger" title="Dispute under review">
            Your university’s admins are reviewing this deal. Add any evidence below. Don’t confirm or pay further until it’s resolved.
          </Notice>
        </View>
      ) : null}

      {/* Meet-up plan */}
      {!closed || t.exchange.location ? (
        <Card style={{ marginTop: space.lg }}>
          <Micro>Meet-up</Micro>
          {t.exchange.location ? (
            <View style={{ marginTop: space.sm }}>
              <KeyValue label="Where" value={t.exchange.location} />
              <KeyValue label="When" value={dateTime(t.exchange.time)} />
              <KeyValue label="Payment" value={t.payment_method ? PAY_LABEL[t.payment_method] : undefined} />
              <KeyValue label="Proposed by" value={proposedByMe ? 'You' : other.full_name} />
              <KeyValue label="Status" value={t.exchange.confirmed_at ? `Confirmed ${dateTime(t.exchange.confirmed_at)}` : proposedByMe ? `Waiting for ${other.full_name.split(' ')[0]}` : 'Needs your confirmation'} />
            </View>
          ) : (
            <Body muted style={{ marginTop: space.sm }}>
              No plan yet. Suggest a busy public spot on campus and a time that works.
            </Body>
          )}
          <View style={{ gap: space.sm, marginTop: space.md }}>
            {t.can.confirm_exchange ? <CtaButton title="Confirm this plan" onPress={() => post.mutateAsync({ path: 'confirm-exchange' }).then(() => toast('Meet-up confirmed')).catch(() => undefined)} /> : null}
            {t.can.propose_exchange ? <Button title={t.exchange.location ? 'Suggest a different plan' : 'Propose a meet-up'} variant={t.can.confirm_exchange ? 'secondary' : 'primary'} icon="map-pin" onPress={() => setSheet('plan')} /> : null}
          </View>
        </Card>
      ) : null}

      {/* Handover */}
      {t.can.confirm_handover || t.can.confirm_receipt || t.status === 'handover_pending' ? (
        <Card style={{ marginTop: space.lg }} tone={myConfirm ? 'surface' : 'ink'}>
          <Micro color={myConfirm ? undefined : colors.onInk}>{seller ? 'Handover' : 'Receipt'}</Micro>
          <Body style={{ marginTop: 6, color: myConfirm ? colors.ink : colors.onInk }}>
            {myConfirm
              ? `You confirmed ${dateTime(myConfirm)}. ${theirConfirm ? '' : `Waiting for ${other.full_name.split(' ')[0]} to confirm.`}`
              : seller
                ? 'After you meet, hand over the item and receive payment, confirm here. The deal completes when the buyer also confirms.'
                : 'After you meet, inspect the item and pay, then confirm here. The deal completes when the seller also confirms.'}
          </Body>
          {!myConfirm && (t.can.confirm_handover || t.can.confirm_receipt) ? (
            <Button title={seller ? 'I handed it over' : 'I received it'} variant="accent" icon="check-circle" onPress={confirmMySide} style={{ marginTop: space.md }} />
          ) : null}
        </Card>
      ) : null}

      {/* Completed */}
      {t.status === 'completed' ? (
        <Card tone="cobalt" style={{ marginTop: space.lg }}>
          <Micro color={colors.white}>Completed {dateTime(t.completed_at)}</Micro>
          <Display size={28} color={colors.white} style={{ marginTop: 6 }}>
            Deal done
          </Display>
          {t.can.review ? <Button title={`Rate ${other.full_name.split(' ')[0]}`} variant="secondary" icon="star" onPress={() => setSheet('review')} style={{ marginTop: space.md, backgroundColor: colors.white, borderColor: colors.white }} /> : <Body style={{ color: colors.white, marginTop: 6 }}>Thanks for rating this deal.</Body>}
        </Card>
      ) : null}

      {/* Payment record */}
      <View style={{ marginTop: space.lg }}>
        <Notice tone="info" title="Payment happens between you" icon="info">
          {t.payments?.[0]?.note ?? 'Pay or get paid in person. CampCart never processes or verifies payments — check UPI transfers in your own banking app, not screenshots.'}
        </Notice>
      </View>

      {t.counterpart_contact ? (
        <Card style={{ marginTop: space.lg }}>
          <Micro>Seller’s contact (shared for this deal)</Micro>
          {t.counterpart_contact.phone ? <Button title={t.counterpart_contact.phone} variant="ghost" icon="phone" onPress={() => Linking.openURL(`tel:${t.counterpart_contact?.phone}`)} style={{ alignSelf: 'flex-start' }} /> : null}
          {t.counterpart_contact.email ? <Button title={t.counterpart_contact.email} variant="ghost" icon="mail" onPress={() => Linking.openURL(`mailto:${t.counterpart_contact?.email}`)} style={{ alignSelf: 'flex-start' }} /> : null}
        </Card>
      ) : null}

      {/* Evidence */}
      <Card style={{ marginTop: space.lg }}>
        <Micro>Evidence</Micro>
        <Small style={{ marginTop: 4 }}>Photos of the item at handover, receipts or chat screenshots help admins if something goes wrong.</Small>
        {evidence.data?.length ? (
          <Row wrap style={{ marginTop: space.md }}>
            {evidence.data.map((e) =>
              e.mime_type.startsWith('image/') && e.url ? (
                <Pressable key={e.id} onPress={() => Linking.openURL(mediaUrl(e.url) ?? '')} accessibilityRole="imagebutton" accessibilityLabel={`Evidence from ${e.mine ? 'you' : other.full_name}`}>
                  <Image source={{ uri: mediaUrl(e.url) }} style={{ width: 72, height: 72, borderRadius: radius.sm }} contentFit="cover" />
                </Pressable>
              ) : (
                <Chip key={e.id} label="PDF" icon="file-text" onPress={() => e.url && Linking.openURL(mediaUrl(e.url) ?? '')} />
              ),
            )}
          </Row>
        ) : null}
        {t.status !== 'cancelled' ? (
          <Row wrap style={{ marginTop: space.md }}>
            <Chip label="Take photo" icon="camera" onPress={() => addEvidence('camera')} />
            <Chip label="Photo" icon="image" onPress={() => addEvidence('library')} />
            <Chip label="PDF" icon="file" onPress={() => addEvidence('pdf')} />
          </Row>
        ) : null}
      </Card>

      {/* Timeline */}
      <Micro style={{ marginTop: space.xl, marginBottom: space.sm }}>History</Micro>
      {(t.events ?? []).map((e) => (
        <Row key={e.id} gap={space.md} style={{ paddingVertical: 8, alignItems: 'flex-start' }}>
          <Icon name="circle" size={10} color={colors.ink3} style={{ marginTop: 5 }} />
          <View style={{ flex: 1 }}>
            <Body>{humanize(e.event_type)}</Body>
            {e.note ? <Small>{e.note}</Small> : null}
            <Small>
              {dateTime(e.created_at)} · {e.actor_role === 'system' ? 'CampCart' : e.actor_role === t.viewer_role ? 'You' : humanize(e.actor_role)}
            </Small>
          </View>
        </Row>
      ))}

      {/* Problems */}
      {t.can.cancel || t.can.dispute ? (
        <View style={{ marginTop: space.xl, gap: space.sm }}>
          {t.can.dispute ? <Button title="Report a problem with this deal" variant="secondary" icon="alert-triangle" onPress={() => setSheet('dispute')} /> : null}
          {t.can.cancel ? <Button title="Cancel deal" variant="danger" onPress={() => setSheet('cancel')} /> : null}
        </View>
      ) : null}

      <PlanSheet
        visible={sheet === 'plan'}
        onClose={() => setSheet(null)}
        methods={config.data?.payment_methods ?? ['cash', 'upi', 'other_offline']}
        initial={{ location: t.exchange.location ?? '', method: t.payment_method ?? 'cash' }}
        onSubmit={(body) => post.mutateAsync({ path: 'propose-exchange', body }).then(() => { setSheet(null); toast('Plan sent — waiting for confirmation') })}
      />
      <ReasonSheet
        visible={sheet === 'cancel'}
        onClose={() => setSheet(null)}
        title="Cancel deal"
        intro={`${other.full_name} will be told why. The listing goes back on sale.`}
        min={5}
        cta="Cancel deal"
        onSubmit={(reason) => post.mutateAsync({ path: 'cancel', body: { reason } }).then(() => { setSheet(null); toast('Deal cancelled') })}
      />
      <DisputeSheet visible={sheet === 'dispute'} onClose={() => setSheet(null)} onSubmit={(body) => post.mutateAsync({ path: 'dispute', body }).then(() => { setSheet(null); toast('Dispute sent to your university admins') })} />
      <ReviewSheet visible={sheet === 'review'} onClose={() => setSheet(null)} name={other.full_name} transactionId={t.id} onDone={() => { setSheet(null); void q.refetch() }} />
    </Screen>
  )
}

function PlanSheet({ visible, onClose, onSubmit, methods, initial }: { visible: boolean; onClose: () => void; onSubmit: (b: { location: string; time: string; payment_method: PaymentMethod }) => Promise<unknown>; methods: PaymentMethod[]; initial: { location: string; method: PaymentMethod } }) {
  const [location, setLocation] = useState(initial.location)
  const [when, setWhen] = useState<Date | null>(null)
  const [method, setMethod] = useState<PaymentMethod>(methods.includes(initial.method) ? initial.method : methods[0])
  const timeErr = exchangeTimeError(when)
  const locErr = location.trim().length < 3 ? 'Where will you meet? (at least 3 characters)' : null
  return (
    <Sheet visible={visible} onClose={onClose} title="Meet-up plan">
      <Input label="Place on campus" value={location} onChangeText={setLocation} placeholder="e.g. Central library entrance" maxLength={200} error={location && locErr ? locErr : undefined} />
      <WhenPicker value={when} onChange={setWhen} />
      <View style={{ height: space.md }} />
      <Picker label="Payment" value={method} options={methods.map((m) => ({ value: m, label: PAY_LABEL[m] }))} onChange={setMethod} />
      <Button title="Send plan" full disabled={!!timeErr || !!locErr} onPress={() => onSubmit({ location: location.trim(), time: (when as Date).toISOString(), payment_method: method }).catch(() => undefined)} />
    </Sheet>
  )
}

function ReasonSheet({ visible, onClose, title, intro, min, cta, onSubmit }: { visible: boolean; onClose: () => void; title: string; intro: string; min: number; cta: string; onSubmit: (reason: string) => Promise<unknown> }) {
  const [reason, setReason] = useState('')
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <Body muted style={{ marginBottom: space.md }}>{intro}</Body>
      <Input label="Reason" value={reason} onChangeText={setReason} multiline maxLength={1000} hint={`At least ${min} characters`} />
      <Button title={cta} variant="danger" full disabled={reason.trim().length < min} onPress={() => onSubmit(reason.trim()).catch(() => undefined)} />
    </Sheet>
  )
}

function DisputeSheet({ visible, onClose, onSubmit }: { visible: boolean; onClose: () => void; onSubmit: (b: { reason: string; description: string }) => Promise<unknown> }) {
  const [reason, setReason] = useState<string>('')
  const [description, setDescription] = useState('')
  return (
    <Sheet visible={visible} onClose={onClose} title="Report a problem">
      <Body muted style={{ marginBottom: space.md }}>Your university’s CampCart admins review every dispute. Add photos as evidence after sending.</Body>
      <Picker label="What went wrong?" value={reason} options={DISPUTE_REASONS.map(([v, l]) => ({ value: v, label: l }))} onChange={setReason} />
      <Input label="Describe what happened" value={description} onChangeText={setDescription} multiline maxLength={2000} hint="At least 10 characters. Stick to facts: what, when, what was agreed." />
      <Button title="Send to admins" variant="primary" full disabled={!reason || description.trim().length < 10} onPress={() => onSubmit({ reason, description: description.trim() }).catch(() => undefined)} />
    </Sheet>
  )
}

function ReviewSheet({ visible, onClose, name, transactionId, onDone }: { visible: boolean; onClose: () => void; name: string; transactionId: string; onDone: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const send = useMutation({
    mutationFn: () => api('/reviews', { method: 'POST', body: { transaction_id: transactionId, rating: stars, comment: comment.trim() || null } }),
    onSuccess: () => {
      toast('Thanks for your rating')
      void qc.invalidateQueries({ queryKey: ['profile'] })
      onDone()
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  return (
    <Sheet visible={visible} onClose={onClose} title={`Rate ${name.split(' ')[0]}`}>
      <Row style={{ justifyContent: 'center', marginVertical: space.md }} gap={space.sm}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => setStars(n)} accessibilityRole="button" accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`} accessibilityState={{ selected: stars === n }} hitSlop={6}>
            <Icon name="star" size={36} color={n <= stars ? colors.cobalt : colors.line} />
          </Pressable>
        ))}
      </Row>
      <Input label="Comment (optional)" value={comment} onChangeText={setComment} multiline maxLength={1000} placeholder="How was the exchange?" />
      <Button title="Submit rating" full disabled={!stars} loading={send.isPending} onPress={() => send.mutateAsync().catch(() => undefined)} />
    </Sheet>
  )
}
