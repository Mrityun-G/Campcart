import { Text, View } from 'react-native'

import { colors, fonts } from '@/theme'

/** Round cobalt badge with the stacked CAMP / CART wordmark (matches the admin portal mark). */
export function BrandMark({ size = 44 }: { size?: number }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.cobalt, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ fontFamily: fonts.display, color: colors.white, fontSize: size * 0.22, lineHeight: size * 0.23, textAlign: 'center', letterSpacing: 0.8 }}>
        {'CAMP\nCART'}
      </Text>
    </View>
  )
}
