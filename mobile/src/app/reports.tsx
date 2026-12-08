import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'

import { Body, Button, Card, Display, EmptyState, ErrorState, Loading, Screen, Small, StatusPill, useToast } from '@/components/ui'
import { api, errorMessage, type Paged, upload } from '@/lib/api'
import { dateTime, humanize } from '@/lib/format'
import { pickDocument } from '@/lib/pick'
import type { MyReport } from '@/lib/types'
import { space } from '@/theme'

export default function MyReportsScreen() {
  const qc = useQueryClient()
  const toast = useToast()
  const [uploading, setUploading] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['my-reports'], queryFn: () => api<Paged<MyReport>>('/reports/mine', { query: { page_size: 100 } }) })
  async function addEvidence(id: string) {
    try {
      const file = await pickDocument()
      if (!file) return
      setUploading(id)
      await upload(`/reports/${id}/evidence`, file)
      toast('Evidence securely attached to your report')
      await qc.invalidateQueries({ queryKey: ['my-reports'] })
    } catch (e) {
      toast(errorMessage(e), 'error')
    } finally {
      setUploading(null)
    }
  }
  return (
    <Screen onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Display size={34}>My reports</Display>
      <Body muted style={{ marginTop: space.sm }}>You can track reports and complaints you’ve sent to moderators.</Body>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.items.length ? (
        <View style={{ marginTop: space.md }}>
          {q.data.items.map((r) => (
            <Card key={r.id} onPress={r.target_type === 'transaction' ? () => router.push(`/transaction/${r.target_id}`) : undefined} style={{ marginBottom: space.sm }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
                <Small>{humanize(r.target_type)} · {humanize(r.reason)}</Small>
                <StatusPill status={r.status} />
              </View>
              <Body style={{ marginTop: space.sm }}>{r.description}</Body>
              <Small>Submitted {dateTime(r.created_at)}</Small>
              {r.awaiting_evidence ? <StatusPill status="pending" label="Moderators requested evidence" /> : null}
              {r.awaiting_evidence ? <Button title="Add evidence" icon="paperclip" variant="secondary" loading={uploading === r.id} onPress={() => addEvidence(r.id)} style={{ marginTop: space.sm }} /> : null}
              {r.resolution ? <Body muted style={{ marginTop: space.sm }}>Resolution: {r.resolution}</Body> : null}
            </Card>
          ))}
        </View>
      ) : <EmptyState icon="flag" title="No reports submitted" body="Reports you make about listings, students or deals will appear here." />}
    </Screen>
  )
}
