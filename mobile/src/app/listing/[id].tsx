import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Image } from 'expo-image'
import { Text, View } from 'react-native'

import { Body, Button, Card, Check, Display, ErrorState, Footer, Header, Input, Loading, Micro, Notice, Picker, Row, Screen, SectionHeader, Small, useToast } from '@/components/ui'
import { api, errorMessage, upload } from '@/lib/api'
import { pickFromLibrary, PermissionDenied } from '@/lib/pick'
import { CONDITIONS, MEDIA_ANGLES, type Category, type Media, type ProductDetail } from '@/lib/types'
import { EMPTY_LISTING, listingBody, validateListing, type ListingForm } from '@/lib/validation'
import { useAppConfig } from '@/lib/hooks'
import { money } from '@/lib/format'
import type { PickedMedia } from '@/lib/pick'
import { colors, fonts, space } from '@/theme'

export default function ListingEditorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const isNew = id === 'new'
  const product = useQuery({
    queryKey: ['listing-edit', id],
    queryFn: () => api<ProductDetail>(`/products/${id}/edit`),
    enabled: !isNew,
  })
  if (!isNew && product.isPending) return <Screen header={<Header title="Edit listing" />}><Loading /></Screen>
  if (!isNew && product.isError) return <Screen header={<Header title="Edit listing" />}><ErrorState error={product.error} onRetry={() => product.refetch()} /></Screen>
  return <ListingFormScreen key={id} id={id} initialProduct={product.data} />
}

function toListingForm(p?: ProductDetail): ListingForm {
  if (!p) return EMPTY_LISTING
  return {
    ...EMPTY_LISTING,
    title: p.title,
    category_id: p.category_id ?? '',
    brand: p.brand ?? '',
    model: p.model ?? '',
    description: p.description,
    original_price: String(p.original_price ?? ''),
    selling_price: String(p.selling_price),
    is_negotiable: p.is_negotiable,
    condition: p.condition,
    purchase_date: p.purchase_date ?? '',
    usage_duration: p.usage_duration ?? '',
    reason_for_selling: p.reason_for_selling ?? '',
    known_defects: p.known_defects ?? '',
    included_accessories: p.included_accessories ?? '',
    warranty_info: p.warranty_info ?? '',
    exchange_location: p.exchange_location ?? '',
    contact_method: p.contact_method,
    ownership_confirmed: p.ownership_confirmed ?? false,
    defects_disclosed: p.defects_disclosed ?? false,
  }
}

function ListingFormScreen({ id, initialProduct }: { id: string; initialProduct?: ProductDetail }) {
  const isNew = id === 'new'
  const toast = useToast()
  const qc = useQueryClient()
  const config = useAppConfig()
  const [form, setForm] = useState<ListingForm>(() => toListingForm(initialProduct))
  const [productId, setProductId] = useState<string | null>(isNew ? null : id)
  const [media, setMedia] = useState<PickedMedia[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories'), staleTime: 3_600_000 })
  const product = useQuery({
    queryKey: ['listing-edit', id],
    queryFn: () => api<ProductDetail>(`/products/${id}/edit`),
    enabled: !isNew,
    initialData: initialProduct,
  })

  const set = <K extends keyof ListingForm>(key: K, value: ListingForm[K]) => {
    setForm((v) => ({ ...v, [key]: value }))
    setErrors((v) => ({ ...v, [key]: '' }))
    setServerError(null)
  }
  const remoteMedia: Media[] = product.data?.media ?? []
  const photos = remoteMedia.filter((m) => m.kind === 'image').length + media.filter((m) => m.kind === 'image').length
  const videos = remoteMedia.filter((m) => m.kind === 'video').length + media.filter((m) => m.kind === 'video').length
  const minImages = config.data?.listing_min_images ?? 2
  const submitReady = form.ownership_confirmed && form.defects_disclosed && photos >= minImages
  const displayPrice = Number(form.selling_price.replace(/[₹,\s]/g, ''))

  async function addMedia(videosOnly: boolean) {
    try {
      const picked = await pickFromLibrary({ videos: videosOnly, multiple: true, limit: 10 })
      const chosen = videosOnly ? picked.filter((x) => x.kind === 'video') : picked.filter((x) => x.kind === 'image')
      if (!chosen.length) return
      const max = videosOnly ? (config.data?.listing_max_videos ?? 2) : (config.data?.listing_max_images ?? 8)
      const current = videosOnly ? videos : photos
      setMedia((old) => [...old, ...chosen.slice(0, Math.max(0, max - current))])
      if (chosen.length > max - current) toast(`You can add up to ${max} ${videosOnly ? 'videos' : 'photos'}`, 'info')
    } catch (e) {
      toast(e instanceof PermissionDenied ? e.message : errorMessage(e), 'error')
    }
  }

  async function save(submit = false) {
    const invalid = validateListing(form)
    setErrors(invalid)
    if (Object.values(invalid).some(Boolean)) return
    if (submit && !submitReady) {
      toast(`Add at least ${minImages} photos and confirm ownership and defect disclosure`, 'error')
      return
    }
    setBusy(true)
    setServerError(null)
    try {
      let saved: ProductDetail
      if (isNew && !productId) {
        saved = await api<ProductDetail>('/products', { method: 'POST', body: listingBody(form) })
        setProductId(saved.id)
        router.replace(`/listing/${saved.id}`)
      } else {
        const editId = productId ?? id
        saved = await api<ProductDetail>(`/products/${editId}`, { method: 'PATCH', body: listingBody(form) })
      }
      for (const item of media) {
        const angle = item.kind === 'video' ? 'demo' : 'front'
        if (!(MEDIA_ANGLES as readonly string[]).includes(angle)) throw new Error('Unsupported media type selected')
        await upload(`/products/${saved.id}/media`, item, { angle })
      }
      setMedia([])
      if (submit) {
        await api(`/products/${saved.id}/submit`, { method: 'POST' })
        toast('Your listing is submitted and hidden from buyers until approved')
        await qc.invalidateQueries({ queryKey: ['my-listings'] })
        await qc.invalidateQueries({ queryKey: ['seller'] })
        router.replace('/listings')
        return
      }
      toast('Draft saved')
      await qc.invalidateQueries({ queryKey: ['my-listings'] })
      if (isNew && !productId) router.replace(`/listing/${saved.id}`)
    } catch (e) {
      const message = errorMessage(e)
      setServerError(message)
      toast(message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeMedia(item: Media) {
    try {
      await api(`/products/${productId ?? id}/media/${item.id}`, { method: 'DELETE' })
      await product.refetch()
      toast('Photo removed')
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }

  return (
    <Screen keyboard header={<Header title={isNew ? 'New listing' : 'Edit listing'} />} footer={
      <Footer>
        <Button title="Save draft" variant="secondary" onPress={() => save(false)} loading={busy} style={{ flex: 1 }} />
        <Button title="Submit for review" icon="send" onPress={() => save(true)} loading={busy} disabled={!submitReady} style={{ flex: 1.4 }} />
      </Footer>
    }>
      <Display size={34}>{isNew ? 'List your item' : 'Update listing'}</Display>
      <Body muted style={{ marginTop: space.sm, marginBottom: space.lg }}>Your listing stays private until a university admin approves it.</Body>
      {serverError ? <Notice tone="danger" title={serverError} /> : null}
      {categories.isPending ? <Loading /> : categories.isError ? <ErrorState error={categories.error} onRetry={() => categories.refetch()} /> : (
        <Picker label="Category" required value={form.category_id} options={categories.data.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => set('category_id', v)} error={errors.category_id} />
      )}
      <Input label="Product name" required value={form.title} onChangeText={(v) => set('title', v)} maxLength={120} placeholder="e.g. Noise ColorFit Pro 4" error={errors.title} />
      <Row>
        <View style={{ flex: 1 }}><Input label="Brand" value={form.brand} onChangeText={(v) => set('brand', v)} placeholder="Brand" /></View>
        <View style={{ flex: 1 }}><Input label="Model" value={form.model} onChangeText={(v) => set('model', v)} placeholder="Model" /></View>
      </Row>
      <Input label="Description" required value={form.description} onChangeText={(v) => set('description', v)} multiline maxLength={4000} placeholder="Describe what it is, how it works, and what condition it is in." error={errors.description} />
      <Row>
        <View style={{ flex: 1 }}><Input label="Original price" required value={form.original_price} onChangeText={(v) => set('original_price', v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" prefix="₹" error={errors.original_price} /></View>
        <View style={{ flex: 1 }}><Input label="Your price" required value={form.selling_price} onChangeText={(v) => set('selling_price', v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" prefix="₹" error={errors.selling_price} /></View>
      </Row>
      <Picker label="Condition" required value={form.condition} options={CONDITIONS.map((c) => ({ value: c.value, label: c.label, hint: c.hint }))} onChange={(v) => set('condition', v)} error={errors.condition} />
      <Check checked={form.is_negotiable} onChange={(v) => set('is_negotiable', v)} label="Price is negotiable" />
      <Input label="Purchase date" value={form.purchase_date} onChangeText={(v) => set('purchase_date', v)} placeholder="YYYY-MM-DD" error={errors.purchase_date} />
      <Input label="How long have you used it?" value={form.usage_duration} onChangeText={(v) => set('usage_duration', v)} placeholder="e.g. About 1 year" />
      <Input label="Reason for selling" value={form.reason_for_selling} onChangeText={(v) => set('reason_for_selling', v)} />
      <Input label="Known defects" value={form.known_defects} onChangeText={(v) => set('known_defects', v)} multiline placeholder="List any scratches, faults or issues honestly." />
      <Input label="Included accessories" value={form.included_accessories} onChangeText={(v) => set('included_accessories', v)} />
      <Input label="Warranty information" value={form.warranty_info} onChangeText={(v) => set('warranty_info', v)} />
      <Input label="Preferred campus meet-up spot" value={form.exchange_location} onChangeText={(v) => set('exchange_location', v)} />
      <Picker label="Contact preference" value={form.contact_method} options={[
        { value: 'in_app', label: 'In-app only' }, { value: 'phone', label: 'Phone after a deal' }, { value: 'email', label: 'Email after a deal' },
      ]} onChange={(v) => set('contact_method', v)} />

      <SectionHeader title="Photos & video" />
      <Small>Photos: {photos} · Videos: {videos}. Add at least {minImages} clear photos. Hide serial numbers and personal information.</Small>
      <Row style={{ marginTop: space.sm }}>
        <Button title="Add photos" icon="image" variant="secondary" onPress={() => addMedia(false)} style={{ flex: 1 }} />
        <Button title="Add demo video" icon="video" variant="secondary" onPress={() => addMedia(true)} style={{ flex: 1 }} />
      </Row>
      {remoteMedia.length || media.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
          {remoteMedia.map((m) => (
            <View key={m.id} style={{ width: 84, height: 84, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.sunken }}>
              {m.thumb_url || m.url ? <Image source={{ uri: m.thumb_url ?? m.url! }} style={{ width: 84, height: 84 }} contentFit="cover" /> : null}
              {product.data?.status !== 'approved' ? <Button title="Remove" size="sm" variant="danger" onPress={() => removeMedia(m)} style={{ position: 'absolute', bottom: 1, left: 1 }} /> : null}
            </View>
          ))}
          {media.map((m, i) => <Image key={`${m.uri}-${i}`} source={{ uri: m.uri }} style={{ width: 84, height: 84, borderRadius: 12, backgroundColor: colors.sunken }} contentFit="cover" />)}
        </View>
      ) : null}

      <SectionHeader title="Before submitting" />
      <Check checked={form.ownership_confirmed} onChange={(v) => set('ownership_confirmed', v)} label="I own this item or am authorised to sell it." />
      <Check checked={form.defects_disclosed} onChange={(v) => set('defects_disclosed', v)} label="I have disclosed all known defects." />
      <Card tone="sunken" style={{ marginTop: space.md }}>
        <Micro>Preview</Micro>
        <Text style={{ fontFamily: fonts.semibold, color: colors.ink, fontSize: 18, marginTop: 6 }}>{form.title || 'Your product title'}</Text>
        <Text style={{ fontFamily: fonts.bold, color: colors.ink, fontSize: 22, marginTop: 4 }}>{displayPrice > 0 ? money(displayPrice) : '₹—'}</Text>
        <Body muted>{form.description || 'Your description will appear here.'}</Body>
        <Small>{CONDITIONS.find((c) => c.value === form.condition)?.label ?? 'Condition'} · {form.is_negotiable ? 'Negotiable' : 'Fixed price'}</Small>
      </Card>
    </Screen>
  )
}
