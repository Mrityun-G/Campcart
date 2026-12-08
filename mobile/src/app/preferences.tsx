import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'

import { Body, Button, Card, Chip, Display, EmptyState, ErrorState, Input, Loading, Notice, Picker, Row, Screen, Small, useToast } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import type { Category, Condition, Preference } from '@/lib/types'
import { CONDITIONS } from '@/lib/types'
import { space } from '@/theme'

export default function PreferencesScreen() {
  const qc = useQueryClient()
  const toast = useToast()
  const [category, setCategory] = useState('')
  const [keywords, setKeywords] = useState('')
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const [conditions, setConditions] = useState<Condition[]>([])
  const list = useQuery({ queryKey: ['preferences'], queryFn: () => api<Preference[]>('/preferences') })
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories') })
  const create = useMutation({
    mutationFn: () => api<Preference>('/preferences', { method: 'POST', body: {
      category_id: category || null, keywords: keywords.trim() || null,
      min_budget: min ? Number(min) : null, max_budget: Number(max), conditions, notify: true,
    } }),
    onSuccess: () => {
      setCategory(''); setKeywords(''); setMin(''); setMax(''); setConditions([])
      toast('Wish saved — we’ll match new listings to it')
      void qc.invalidateQueries({ queryKey: ['preferences'] })
      void qc.invalidateQueries({ queryKey: ['feed'] })
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  const remove = useMutation({
    mutationFn: (id: string) => api(`/preferences/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['preferences'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  const valid = Number(max) > 0 && (!min || Number(min) <= Number(max))

  return (
    <Screen onRefresh={() => void list.refetch()} refreshing={list.isRefetching}>
      <Display size={34}>Your wishes</Display>
      <Body muted style={{ marginTop: space.sm }}>Tell us what you’re looking for. Matches help you discover listings; they never make an offer or purchase for you.</Body>
      <Card style={{ marginTop: space.lg }}>
        <Picker label="Category" value={category} options={[
          { value: '', label: 'Any category' }, ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
        ]} onChange={setCategory} />
        <Input label="Product keywords" value={keywords} onChangeText={setKeywords} placeholder="e.g. smart watch, calculator" maxLength={120} />
        <Row>
          <View style={{ flex: 1 }}><Input label="Minimum budget" value={min} onChangeText={(v) => setMin(v.replace(/\D/g, ''))} prefix="₹" keyboardType="number-pad" /></View>
          <View style={{ flex: 1 }}><Input label="Maximum budget" value={max} onChangeText={(v) => setMax(v.replace(/\D/g, ''))} prefix="₹" keyboardType="number-pad" /></View>
        </Row>
        <Small>Preferred condition</Small>
        <Row wrap style={{ marginVertical: space.sm }}>
          {CONDITIONS.map((c) => <Chip key={c.value} label={c.label} selected={conditions.includes(c.value)} onPress={() => setConditions((old) => old.includes(c.value) ? old.filter((x) => x !== c.value) : [...old, c.value])} />)}
        </Row>
        {!valid && max ? <Notice tone="warning" title="Check your budget range">Enter a maximum above zero and no lower than the minimum.</Notice> : null}
        <Button title="Save this wish" icon="target" disabled={!valid || create.isPending} loading={create.isPending} onPress={() => create.mutate()} />
      </Card>
      <Display size={25} style={{ marginTop: space.xl, marginBottom: space.sm }}>Saved wishes</Display>
      {list.isPending ? <Loading /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.length ? list.data.map((p) => (
        <Card key={p.id} style={{ marginBottom: space.sm }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Small>{p.category?.name ?? 'Any category'}{p.keywords ? ` · ${p.keywords}` : ''}</Small>
              <Body style={{ fontWeight: '700' }}>₹{p.min_budget?.toLocaleString('en-IN') ?? '0'} – ₹{p.max_budget.toLocaleString('en-IN')}</Body>
              <Small>{p.conditions.map((c) => CONDITIONS.find((x) => x.value === c)?.label ?? c).join(', ') || 'Any condition'}</Small>
            </View>
            <Button title="Remove" size="sm" variant="ghost" icon="trash-2" onPress={() => remove.mutate(p.id)} />
          </Row>
        </Card>
      )) : <EmptyState icon="target" title="No wishes saved" body="Add your budget and preferred condition above to get relevant campus matches." />}
      <Button title="Back to campus listings" variant="secondary" onPress={() => router.push('/explore')} style={{ marginTop: space.md }} />
    </Screen>
  )
}
