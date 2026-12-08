import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { FlatList, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native'

import { ProductCard } from '@/components/product'
import { Button, Chip, Display, EmptyState, ErrorState, Icon, IconButton, Input, ListItem, Loading, Micro, Picker, Row, Screen, Sheet, Small } from '@/components/ui'
import { api, type Paged, type Query } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { count } from '@/lib/format'
import { CONDITIONS, type Category, type Condition, type ProductCard as Card, type University } from '@/lib/types'
import { colors, fonts, radius, space } from '@/theme'

type Sort = 'newest' | 'relevance' | 'price_asc' | 'price_desc' | 'discount' | 'rating'
const SORTS: { value: Sort; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'relevance', label: 'Best match' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'discount', label: 'Biggest discount' },
  { value: 'rating', label: 'Top-rated sellers' },
]

type Filters = { category: string; conditions: Condition[]; min_price: string; max_price: string; recent_days: number | null; min_seller_rating: number | null; department_id: string; academic_year: number | null }
const NO_FILTERS: Filters = { category: '', conditions: [], min_price: '', max_price: '', recent_days: null, min_seller_rating: null, department_id: '', academic_year: null }

function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export default function Explore() {
  const params = useLocalSearchParams<{ category?: string; sort?: Sort; focus?: string }>()
  return <ExploreContent key={`${params.category ?? ''}:${params.sort ?? ''}:${params.focus ?? ''}`} initialCategory={params.category ?? ''} initialSort={params.sort ?? 'newest'} focus={params.focus} />
}

function ExploreContent({ initialCategory, initialSort, focus }: { initialCategory: string; initialSort: Sort; focus?: string }) {
  const { me } = useAuth()
  const { width } = useWindowDimensions()
  const [text, setText] = useState('')
  const q = useDebounced(text.trim())
  const [sort, setSort] = useState<Sort>(initialSort)
  const [filters, setFilters] = useState<Filters>({ ...NO_FILTERS, category: initialCategory })
  const [draft, setDraft] = useState<Filters>(filters)
  const [sheet, setSheet] = useState<'filters' | 'sort' | null>(null)

  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories'), staleTime: 3_600_000 })
  const unis = useQuery({ queryKey: ['universities'], queryFn: () => api<University[]>('/universities'), staleTime: 3_600_000 })
  const myUni = unis.data?.find((u) => u.id === me?.university.id)

  const query: Query = useMemo(
    () => ({
      q,
      sort: sort === 'relevance' && !q ? 'newest' : sort,
      category: filters.category,
      condition: filters.conditions,
      min_price: filters.min_price,
      max_price: filters.max_price,
      recent_days: filters.recent_days,
      min_seller_rating: filters.min_seller_rating,
      department_id: filters.department_id,
      academic_year: filters.academic_year,
      page_size: 20,
    }),
    [q, sort, filters],
  )

  const results = useInfiniteQuery({
    queryKey: ['products', query],
    queryFn: ({ pageParam }) => api<Paged<Card>>('/products', { query: { ...query, page: pageParam } }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.has_more ? last.page + 1 : undefined),
  })
  const items = results.data?.pages.flatMap((p) => p.items) ?? []
  const total = results.data?.pages[0]?.total
  const activeCount =
    (filters.category ? 1 : 0) + filters.conditions.length + (filters.min_price ? 1 : 0) + (filters.max_price ? 1 : 0) + (filters.recent_days ? 1 : 0) + (filters.min_seller_rating ? 1 : 0) + (filters.department_id ? 1 : 0) + (filters.academic_year ? 1 : 0)

  const cols = width >= 700 ? 3 : 2
  const cardW = (Math.min(width, 1000) - space.lg * 2 - space.md * (cols - 1)) / cols

  return (
    <Screen scroll={false} padded={false}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
        <Display size={36}>Explore</Display>
        <View style={styles.search}>
          <Icon name="search" size={18} color={colors.ink2} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Search title, brand or model"
            placeholderTextColor={colors.ink3}
            returnKeyType="search"
            autoFocus={focus === '1'}
            accessibilityLabel="Search listings"
            style={styles.searchInput}
          />
          {text ? <IconButton icon="x" label="Clear search" onPress={() => setText('')} /> : null}
        </View>
        <Row style={{ marginTop: space.md }}>
          <Chip label={activeCount ? `Filters · ${activeCount}` : 'Filters'} icon="sliders" selected={activeCount > 0} onPress={() => { setDraft(filters); setSheet('filters') }} />
          <Chip label={SORTS.find((s) => s.value === sort)?.label ?? 'Sort'} icon="bar-chart" onPress={() => setSheet('sort')} />
          {activeCount ? <Chip label="Clear" icon="x" onPress={() => setFilters(NO_FILTERS)} /> : null}
        </Row>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: space.md }}>
          <Chip label="All" selected={!filters.category} onPress={() => setFilters((f) => ({ ...f, category: '' }))} />
          {cats.data?.map((c) => (
            <Chip key={c.id} label={c.name} selected={filters.category === c.slug} onPress={() => setFilters((f) => ({ ...f, category: f.category === c.slug ? '' : c.slug }))} />
          ))}
        </ScrollView>
        {total !== undefined ? <Small style={{ marginBottom: space.sm }}>{count(total)} {total === 1 ? 'listing' : 'listings'} at {me?.university.short_name ?? 'your university'}</Small> : null}
      </View>

      {results.isPending ? (
        <Loading />
      ) : results.isError ? (
        <ErrorState error={results.error} onRetry={() => results.refetch()} />
      ) : (
        <FlatList
          key={cols}
          data={items}
          numColumns={cols}
          keyExtractor={(p) => p.id}
          columnWrapperStyle={{ gap: space.md }}
          contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.lg, paddingBottom: space.xxl }}
          renderItem={({ item }) => <ProductCard p={item} width={cardW} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => results.hasNextPage && !results.isFetchingNextPage && results.fetchNextPage()}
          ListFooterComponent={results.isFetchingNextPage ? <Loading /> : undefined}
          refreshing={results.isRefetching && !results.isFetchingNextPage}
          onRefresh={() => results.refetch()}
          ListEmptyComponent={
            <EmptyState
              icon="search"
              title={q || activeCount ? 'No listings match' : 'Nothing listed yet'}
              body={q || activeCount ? 'Try a different word or clear some filters. You can also save a wish and we’ll tell you when it’s listed.' : 'No approved listings at your university yet.'}
              action={activeCount ? 'Clear filters' : undefined}
              onAction={() => setFilters(NO_FILTERS)}
            />
          }
        />
      )}

      <Sheet visible={sheet === 'sort'} onClose={() => setSheet(null)} title="Sort by">
        <View>
          {SORTS.filter((s) => s.value !== 'relevance' || q).map((s) => (
            <ListItem
              key={s.value}
              title={s.label}
              onPress={() => {
                setSort(s.value)
                setSheet(null)
              }}
              right={sort === s.value ? <Icon name="check" size={18} color={colors.cobalt} /> : <View />}
            />
          ))}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'filters'} onClose={() => setSheet(null)} title="Filters">
        <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled">
          <Micro>Condition</Micro>
          <Row wrap style={{ marginVertical: space.sm }}>
            {CONDITIONS.map((c) => (
              <Chip
                key={c.value}
                label={c.label}
                selected={draft.conditions.includes(c.value)}
                onPress={() => setDraft((d) => ({ ...d, conditions: d.conditions.includes(c.value) ? d.conditions.filter((x) => x !== c.value) : [...d.conditions, c.value] }))}
              />
            ))}
          </Row>
          <Micro style={{ marginTop: space.md }}>Price (₹)</Micro>
          <Row style={{ marginTop: space.sm }}>
            <View style={{ flex: 1 }}>
              <Input label="Min" value={draft.min_price} onChangeText={(v) => setDraft((d) => ({ ...d, min_price: v.replace(/\D/g, '') }))} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <Input label="Max" value={draft.max_price} onChangeText={(v) => setDraft((d) => ({ ...d, max_price: v.replace(/\D/g, '') }))} keyboardType="number-pad" error={draft.min_price && draft.max_price && Number(draft.min_price) > Number(draft.max_price) ? 'Below min' : undefined} />
            </View>
          </Row>
          <Micro>Listed within</Micro>
          <Row wrap style={{ marginVertical: space.sm }}>
            {[1, 7, 30].map((d) => (
              <Chip key={d} label={d === 1 ? '24 hours' : `${d} days`} selected={draft.recent_days === d} onPress={() => setDraft((x) => ({ ...x, recent_days: x.recent_days === d ? null : d }))} />
            ))}
          </Row>
          <Micro style={{ marginTop: space.md }}>Seller rating</Micro>
          <Row wrap style={{ marginVertical: space.sm }}>
            {[3, 4, 4.5].map((r) => (
              <Chip key={r} label={`${r}★ & up`} selected={draft.min_seller_rating === r} onPress={() => setDraft((x) => ({ ...x, min_seller_rating: x.min_seller_rating === r ? null : r }))} />
            ))}
          </Row>
          {myUni ? (
            <View style={{ marginTop: space.md }}>
              <Picker label="Seller's department" value={draft.department_id} options={[{ value: '', label: 'Any department' }, ...myUni.departments.map((d) => ({ value: d.id, label: d.name }))]} onChange={(v) => setDraft((x) => ({ ...x, department_id: v }))} />
              <Picker label="Seller's year" value={draft.academic_year ?? 0} options={[{ value: 0, label: 'Any year' }, ...Array.from({ length: myUni.max_academic_year }, (_, i) => ({ value: i + 1, label: `Year ${i + 1}` }))]} onChange={(v) => setDraft((x) => ({ ...x, academic_year: v || null }))} />
            </View>
          ) : null}
        </ScrollView>
        <Row style={{ marginTop: space.md }}>
          <Button title="Reset" variant="secondary" onPress={() => setDraft({ ...NO_FILTERS, category: draft.category })} style={{ flex: 1 }} />
          <Button
            title="Show results"
            onPress={() => {
              setFilters(draft)
              setSheet(null)
            }}
            disabled={!!(draft.min_price && draft.max_price && Number(draft.min_price) > Number(draft.max_price))}
            style={{ flex: 1.4 }}
          />
        </Row>
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.surface, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, paddingLeft: space.lg, minHeight: 50, marginTop: space.md },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 15, color: colors.ink, paddingVertical: 12 },
})
