import React from 'react'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'

const COINGECKO_ATTRIBUTION_URL =
  'https://www.coingecko.com/en/api?utm_source=seekerlens&utm_medium=referral'

/**
 * Official CoinGecko Attribution Badge
 * Strictly complies with CoinGecko's Attribution Guide:
 * - Approved wording ("Data provided by CoinGecko")
 * - Font size >= 12px (above 10pt minimum), high legibility
 * - Direct hyperlink to CoinGecko
 */
export function CoinGeckoAttribution({ compact = false }: { compact?: boolean }) {
  return (
    <Pressable
      onPress={() => void Linking.openURL(COINGECKO_ATTRIBUTION_URL)}
      style={({ pressed }) => [
        styles.container,
        compact && styles.containerCompact,
        pressed && styles.pressed,
      ]}
      accessibilityRole="link"
      accessibilityLabel="Data provided by CoinGecko"
    >
      <View style={styles.dot} />
      <Text style={styles.text}>Data provided by CoinGecko ↗</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(141, 198, 63, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(141, 198, 63, 0.38)',
  },
  containerCompact: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pressed: {
    opacity: 0.75,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#8DC63F',
  },
  text: {
    color: '#C7F284',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
})
