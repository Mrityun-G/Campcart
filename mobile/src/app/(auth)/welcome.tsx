import { router } from 'expo-router'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'

import { BrandMark } from '@/components/brand'
import { Body, Button, CtaButton, Display, Icon, Micro, Row, Screen } from '@/components/ui'
import { colors, fonts, radius, space } from '@/theme'

const PROMISES = [
  { icon: 'shield', text: 'Only verified students of your university' },
  { icon: 'check-square', text: 'Every listing approved by campus admins' },
  { icon: 'users', text: 'Meet on campus, pay in person — no middleman' },
] as const

export default function Welcome() {
  const { height } = useWindowDimensions()
  const compact = height < 720
  return (
    <Screen edges={['top', 'bottom']} style={{ flexGrow: 1 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Row gap={10}>
          <BrandMark size={40} />
          <Text style={styles.word}>CampCart</Text>
        </Row>
        <Micro>Campus marketplace</Micro>
      </Row>

      <View style={{ marginTop: compact ? space.xl : space.xxl * 1.5 }}>
        <Display size={compact ? 52 : 64}>Buy smart.</Display>
        <Display size={compact ? 52 : 64}>Sell easy.</Display>
        <Display size={compact ? 52 : 64} color={colors.cobalt}>
          Stay connected.
        </Display>
      </View>

      <View style={styles.panel}>
        {PROMISES.map((p) => (
          <Row key={p.text} gap={space.md} style={{ paddingVertical: 6 }}>
            <View style={styles.dot}>
              <Icon name={p.icon} size={16} color={colors.white} />
            </View>
            <Body style={{ flex: 1, color: colors.onInk }}>{p.text}</Body>
          </Row>
        ))}
      </View>

      <View style={{ flex: 1, minHeight: space.xl }} />
      <CtaButton title="Create your account" onPress={() => router.push('/register')} />
      <Button title="I already have an account" variant="ghost" onPress={() => router.push('/login')} style={{ marginTop: space.sm }} />
      <Text style={styles.fine}>Use your official university email. CampCart never processes payments.</Text>
    </Screen>
  )
}

const styles = StyleSheet.create({
  word: { fontFamily: fonts.display, fontSize: 24, color: colors.ink, textTransform: 'uppercase', letterSpacing: 0.4 },
  panel: { backgroundColor: colors.ink, borderRadius: radius.lg, padding: space.lg, marginTop: space.xl, gap: 2 },
  dot: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.cobalt, alignItems: 'center', justifyContent: 'center' },
  fine: { fontFamily: fonts.regular, fontSize: 12, color: colors.ink3, textAlign: 'center', marginTop: space.sm },
})
