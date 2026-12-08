/**
 * Listing media: a swipeable gallery of photos and videos. Photos open full-screen with
 * pinch-free zoom (contain). Videos play with native controls via expo-video and never autoplay.
 */
import { Image } from 'expo-image'
import { useVideoPlayer, VideoView } from 'expo-video'
import { useState } from 'react'
import { FlatList, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { mediaUrl } from '@/lib/api'
import { humanize } from '@/lib/format'
import type { Media } from '@/lib/types'
import { colors, fonts, radius, space } from '@/theme'
import { Icon, IconButton } from './ui'

export function VideoPlayer({ uri, height }: { uri: string; height: number }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false
    p.muted = false
  })
  return (
    <VideoView
      player={player}
      style={{ width: '100%', height, backgroundColor: colors.ink }}
      nativeControls
      contentFit="contain"
      fullscreenOptions={{ enable: true }}
      allowsPictureInPicture={false}
      accessibilityLabel="Listing video"
    />
  )
}

export function MediaGallery({ media, height }: { media: Media[]; height?: number }) {
  const { width } = useWindowDimensions()
  const w = Math.min(width, 720)
  const h = height ?? Math.round(w * 0.95)
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState<string | null>(null)
  const sorted = [...media].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'image' ? -1 : 1))

  if (!sorted.length)
    return (
      <View style={{ width: w, height: h * 0.6, backgroundColor: colors.sunken, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="image" size={36} color={colors.ink3} />
        <Text style={{ fontFamily: fonts.medium, color: colors.ink3, marginTop: 8 }}>No photos yet</Text>
      </View>
    )

  return (
    <View>
      <FlatList
        data={sorted}
        keyExtractor={(m) => m.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / w))}
        onScroll={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / w))}
        scrollEventThrottle={64}
        renderItem={({ item }) => {
          const uri = mediaUrl(item.url)
          return (
            <View style={{ width: w, height: h, backgroundColor: colors.sunken }}>
              {item.kind === 'video' && uri ? (
                <VideoPlayer uri={uri} height={h} />
              ) : uri ? (
                <Pressable onPress={() => setZoom(uri)} accessibilityRole="imagebutton" accessibilityLabel={`Photo: ${humanize(item.angle)}. Tap to enlarge`} style={{ flex: 1 }}>
                  <Image source={{ uri }} placeholder={item.thumb_url ? { uri: mediaUrl(item.thumb_url) } : undefined} style={{ flex: 1 }} contentFit="cover" transition={150} />
                </Pressable>
              ) : null}
              {item.angle && item.angle !== 'other' ? (
                <View style={styles.angle}>
                  <Text style={styles.angleText}>{humanize(item.angle)}</Text>
                </View>
              ) : null}
            </View>
          )
        }}
      />
      {sorted.length > 1 ? (
        <View style={styles.dots} accessibilityLabel={`Item ${index + 1} of ${sorted.length}`}>
          {sorted.map((m, i) => (
            <View key={m.id} style={[styles.dot, i === index && styles.dotOn]}>
              {m.kind === 'video' && i !== index ? <Icon name="play" size={6} color={colors.ink} /> : null}
            </View>
          ))}
        </View>
      ) : null}
      <Modal visible={!!zoom} animationType="fade" onRequestClose={() => setZoom(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.ink }}>
          <View style={{ alignItems: 'flex-end', padding: space.sm }}>
            <IconButton icon="x" label="Close photo" color={colors.onInk} onPress={() => setZoom(null)} />
          </View>
          {zoom ? <Image source={{ uri: zoom }} style={{ flex: 1 }} contentFit="contain" /> : null}
        </SafeAreaView>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  angle: { position: 'absolute', left: space.md, bottom: space.md, backgroundColor: 'rgba(14,15,18,0.7)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  angleText: { color: colors.onInk, fontFamily: fonts.semibold, fontSize: 11 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  dotOn: { width: 22, backgroundColor: colors.ink },
})
