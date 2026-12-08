import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Image } from 'expo-image'
import { Text, View } from 'react-native'

import { Avatar, Body, Button, Card, Display, ErrorState, Footer, Header, Icon, IconButton, Input, Loading, Notice, Row, Screen, Small, useToast } from '@/components/ui'
import { api, errorMessage, mediaUrl, upload } from '@/lib/api'
import { pickFromLibrary } from '@/lib/pick'
import { dateTime } from '@/lib/format'
import { useIsScreenFocused } from '@/lib/hooks'
import type { ConversationDetail, Message } from '@/lib/types'
import { colors, fonts, space } from '@/theme'

type MessagePage = { items: Message[]; has_more: boolean }

export default function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const focused = useIsScreenFocused()
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState('')
  const detail = useQuery({ queryKey: ['conversation', id], queryFn: () => api<ConversationDetail>(`/conversations/${id}`) })
  const messages = useQuery({ queryKey: ['messages', id], queryFn: () => api<MessagePage>(`/conversations/${id}/messages`, { query: { limit: 100 } }), refetchInterval: focused ? 5_000 : false })
  const send = useMutation({
    mutationFn: () => api<Message>(`/conversations/${id}/messages`, { method: 'POST', body: { body: text.trim() } }),
    onSuccess: () => {
      setText('')
      void qc.invalidateQueries({ queryKey: ['messages', id] })
      void qc.invalidateQueries({ queryKey: ['conversations'] })
      void qc.invalidateQueries({ queryKey: ['unread', 'messages'] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })

  async function sendPhoto() {
    try {
      const file = (await pickFromLibrary())[0]
      if (!file) return
      await upload(`/conversations/${id}/images`, file)
      await qc.invalidateQueries({ queryKey: ['messages', id] })
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }
  async function block() {
    if (!detail.data) return
    try {
      await api('/blocks', { method: 'POST', body: { student_id: detail.data.other.id, reason: 'Blocked from conversation' } })
      toast('This student is blocked; messaging and offers are disabled')
      await qc.invalidateQueries({ queryKey: ['conversation', id] })
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }
  if (detail.isPending) return <Screen header={<Header title="Conversation" />}><Loading /></Screen>
  if (detail.isError) return <Screen header={<Header title="Conversation" />}><ErrorState error={detail.error} onRetry={() => detail.refetch()} /></Screen>
  const c = detail.data
  if (!c) return null

  return (
    <Screen keyboard scroll header={
      <Header title="Messages" right={<Button title="Report" size="sm" variant="ghost" icon="flag" onPress={() => router.push({ pathname: '/report', params: { type: 'conversation', id, name: c.product.title } })} />} />
    } footer={
      <Footer>
        {c.is_locked || c.blocked ? <Notice tone="warning" title={c.is_locked ? 'Chat locked by an administrator' : 'Messaging is disabled between these accounts'} /> : (
          <Row gap={space.sm}>
            <IconButton icon="image" label="Share photo" onPress={() => void sendPhoto()} />
            <View style={{ flex: 1 }}><Input label="Message" value={text} onChangeText={setText} placeholder="Keep it kind and on topic" maxLength={2000} /></View>
            <Button title="Send" icon="send" disabled={!text.trim() || send.isPending} loading={send.isPending} onPress={() => send.mutate()} />
          </Row>
        )}
      </Footer>
    }>
      <Card onPress={() => router.push(`/product/${c.product.id}`)} label={`Listing: ${c.product.title}`}>
        <Row gap={space.md}>
          <Avatar name={c.other.full_name} url={c.other.avatar_url} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>{c.other.full_name}</Text>
            <Small>{c.product.title} · ₹{c.product.selling_price.toLocaleString('en-IN')}</Small>
          </View>
          <Icon name="chevron-right" size={18} color={colors.ink3} />
        </Row>
      </Card>
      <Notice tone="info" title="Stay safe in chat">
        Never share passwords or OTPs. Verify payments in your own UPI/bank app—not screenshots. Meet somewhere busy on campus.
      </Notice>
      {messages.isPending ? <Loading /> : messages.isError ? <ErrorState error={messages.error} onRetry={() => messages.refetch()} /> : messages.data.items.length ? (
        <View style={{ gap: space.sm, marginTop: space.lg }}>
          {messages.data.items.map((m) => (
            <View key={m.id} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '88%', padding: space.md, borderRadius: 16, backgroundColor: m.mine ? colors.cobalt : colors.surface }}>
              {m.body ? <Body style={{ color: m.mine ? colors.white : colors.ink }}>{m.body}</Body> : null}
              {m.image_url ? <Image source={{ uri: mediaUrl(m.image_url) }} style={{ width: 220, height: 180, borderRadius: 10, marginTop: m.body ? space.sm : 0 }} contentFit="cover" /> : null}
              <Row style={{ justifyContent: 'space-between', marginTop: space.xs }}>
                <Small style={{ color: m.mine ? '#E4E8FF' : colors.ink3 }}>{dateTime(m.created_at)}</Small>
                {m.flags.length ? <Icon name="shield" size={14} color={m.mine ? colors.white : colors.warning} /> : null}
              </Row>
            </View>
          ))}
        </View>
      ) : (
        <View style={{ alignItems: 'center', paddingVertical: space.xxl }}>
          <Display size={26}>Say hello</Display>
          <Small>This chat is only visible to you and {c.other.full_name}.</Small>
        </View>
      )}
      {!c.blocked ? <Button title={`Block ${c.other.full_name.split(' ')[0]}`} icon="slash" variant="ghost" onPress={block} style={{ marginTop: space.xl }} /> : null}
    </Screen>
  )
}
