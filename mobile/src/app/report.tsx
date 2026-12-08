import { useMutation } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'

import { Body, Button, Display, Footer, Header, Input, Notice, Picker, Screen, useToast } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { REPORT_REASONS } from '@/lib/types'
import { space } from '@/theme'

const TYPES = ['product', 'student', 'conversation', 'message', 'review', 'transaction'] as const
type TargetType = typeof TYPES[number]

export default function ReportScreen() {
  const params = useLocalSearchParams<{ type?: string; id?: string; name?: string }>()
  const toast = useToast()
  const [reason, setReason] = useState<string>('')
  const [description, setDescription] = useState('')
  const targetType = TYPES.includes(params.type as TargetType) ? params.type as TargetType : 'product'
  const submit = useMutation({
    mutationFn: () => api('/reports', { method: 'POST', body: { target_type: targetType, target_id: params.id, reason, description: description.trim() } }),
    onSuccess: () => {
      toast('Report sent to your university’s moderation team')
      router.replace('/reports')
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  const valid = !!params.id && !!reason && description.trim().length >= 10

  return (
    <Screen keyboard header={<Header title="Report" />} footer={<Footer><Button title="Send report" icon="flag" onPress={() => submit.mutate()} loading={submit.isPending} disabled={!valid} /></Footer>}>
      <Display size={34}>Report a concern</Display>
      <Body muted style={{ marginTop: space.sm, marginBottom: space.lg }}>
        Reports are reviewed by authorised university moderators. Share facts, not private account details.
      </Body>
      {!params.id ? <Notice tone="danger" title="This report is missing its target. Go back and open Report from the item or profile." /> : null}
      {params.name ? <Notice tone="neutral" title={`About: ${params.name}`} /> : null}
      <Picker label="What happened?" required value={reason} options={REPORT_REASONS.map(([value, label]) => ({ value, label }))} onChange={setReason} />
      <Input label="What should moderators know?" required multiline maxLength={2000} value={description} onChangeText={setDescription} placeholder="Include the relevant details and when it happened." hint="At least 10 characters. Your report is visible to moderation staff, not other students." />
    </Screen>
  )
}
