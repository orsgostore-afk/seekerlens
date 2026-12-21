import React, { useCallback, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useFocusEffect } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { Image } from 'expo-image'
import * as Haptics from 'expo-haptics'
import { SeekerHeader } from '@/components/seekerlens/seeker-header'
import { CoinGeckoAttribution } from '@/components/seekerlens/coingecko-attribution'
import { C, S } from '@/components/seekerlens/theme'
import { loadWatchlist, removeWatchlistItem, WatchlistAlertItem } from '@/components/seekerlens/seeker-store'
import { fetchRadarData, formatCompactNumber, formatUsdPrice, RadarPoolItem } from '@/services/coingecko-service'
import { SEEKER_SKR_MINT } from '@/constants/seeker-tokens'

function poolAgeLabel(iso: string | null) {
  if (!iso) return ''
  const hours = (Date.now() - new Date(iso).getTime()) / 3_600_000
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m old`
  if (hours < 48) return `${Math.round(hours)}h old`
  return `${Math.round(hours / 24)}d old`
}

export default function RadarScreen() {
  const [tab, setTab] = useState<'trending' | 'new'>('trending')
  const [watchlist, setWatchlist] = useState<WatchlistAlertItem[]>([])

  const radar = useQuery({ queryKey: ['radar'], queryFn: fetchRadarData, refetchInterval: 60_000 })

  useFocusEffect(
    useCallback(() => {
      void loadWatchlist().then(setWatchlist)
    }, []),
  )

  const pools = (tab === 'trending' ? radar.data?.trendingPools : radar.data?.newPools) ?? []
  const sol = radar.data?.benchmarks?.solana

  const openToken = (mint: string) => {
    void Haptics.selectionAsync()
    router.push({ pathname: '/token/[mint]', params: { mint } })
  }

  return (
    <SafeAreaView style={S.screen} edges={['top']}>
      <SeekerHeader />
      <ScrollView
        contentContainerStyle={S.scroll}
        refreshControl={
          <RefreshControl refreshing={radar.isRefetching} onRefresh={() => void radar.refetch()} tintColor={C.green} />
        }
      >
        <View style={S.between}>
          <Text style={S.h1}>Solana Radar</Text>
          {sol?.usd != null && (
            <Text style={S.dim}>
              SOL {formatUsdPrice(sol.usd)}{' '}
              <Text style={{ color: (sol.usd_24h_change ?? 0) >= 0 ? C.green : C.red }}>
                {(sol.usd_24h_change ?? 0) >= 0 ? '+' : ''}
                {(sol.usd_24h_change ?? 0).toFixed(2)}%
              </Text>
            </Text>
          )}
        </View>

        {radar.data?.skrToken && (
          <Pressable style={[S.card, styles.skrCard]} onPress={() => openToken(SEEKER_SKR_MINT)}>
            <View style={S.between}>
              <View style={S.row}>
                {radar.data.skrToken.imageUrl ? (
                  <Image source={{ uri: radar.data.skrToken.imageUrl }} style={styles.icon} />
                ) : null}
                <View>
                  <Text style={styles.skrBadge}>SEEKER ECOSYSTEM</Text>
                  <Text style={S.h2}>$SKR · {radar.data.skrToken.name}</Text>
                </View>
              </View>
              <Text style={styles.price}>{formatUsdPrice(radar.data.skrToken.priceUsd)}</Text>
            </View>
            <Text style={S.dim}>
              Liquidity ${formatCompactNumber(radar.data.skrToken.reserveUsd)} · 24h vol $
              {formatCompactNumber(radar.data.skrToken.volume24hUsd)} · tap to X-Ray
            </Text>
          </Pressable>
        )}

        {watchlist.length > 0 && (
          <View style={S.card}>
            <Text style={S.h2}>🔔 Your alerts</Text>
            {watchlist.map((w) => (
              <View key={w.mintAddress} style={styles.watchRow}>
                <Pressable style={{ flex: 1 }} onPress={() => openToken(w.mintAddress)}>
                  <Text style={styles.rowTitle}>{w.symbol}</Text>
                  <Text style={S.label}>
                    {w.targetAboveUsd > 0 ? `≥ ${formatUsdPrice(w.targetAboveUsd)}` : 'price alert fired'} ·{' '}
                    {w.minLiquidityUsd > 0 ? `liq floor $${formatCompactNumber(w.minLiquidityUsd)}` : 'liq alert fired'}
                  </Text>
                </Pressable>
                <Pressable
                  hitSlop={10}
                  onPress={() => void removeWatchlistItem(w.mintAddress).then(setWatchlist)}
                >
                  <Text style={{ color: C.red, fontWeight: '700' }}>Remove</Text>
                </Pressable>
              </View>
            ))}
            <Text style={S.label}>Checked every 60s against CoinGecko while SeekerLens is open; fires native notifications.</Text>
          </View>
        )}

        <View style={styles.segment}>
          {(['trending', 'new'] as const).map((k) => (
            <Pressable key={k} style={[styles.segBtn, tab === k && styles.segActive]} onPress={() => setTab(k)}>
              <Text style={[styles.segText, tab === k && { color: C.green }]}>
                {k === 'trending' ? '🔥 Trending pools' : '🆕 New pools (rug-risk zone)'}
              </Text>
            </Pressable>
          ))}
        </View>

        {radar.isLoading ? (
          <ActivityIndicator color={C.green} style={{ marginTop: 30 }} />
        ) : radar.isError ? (
          <View style={S.card}>
            <Text style={S.body}>Could not reach the SeekerLens proxy.</Text>
            <Text style={S.dim}>{radar.error instanceof Error ? radar.error.message : ''}</Text>
            <Text style={S.label}>Check the proxy URL in Seeker ID → Settings.</Text>
          </View>
        ) : (
          pools.map((p: RadarPoolItem) => (
            <Pressable
              key={p.poolAddress}
              style={({ pressed }) => [styles.poolCard, pressed && { opacity: 0.7 }]}
              onPress={() => openToken(p.baseTokenAddress)}
            >
              <View style={S.row}>
                {p.baseTokenImage ? (
                  <Image source={{ uri: p.baseTokenImage }} style={styles.icon} />
                ) : (
                  <View style={[styles.icon, { backgroundColor: C.cardAlt }]} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {p.name}
                  </Text>
                  <Text style={S.label} numberOfLines={1}>
                    {p.dexName} · {poolAgeLabel(p.poolCreatedAt)} · {p.txns24hBuys}B/{p.txns24hSells}S
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.rowTitle}>{formatUsdPrice(p.priceUsd)}</Text>
                  <Text style={{ color: p.priceChange24h >= 0 ? C.green : C.red, fontSize: 12, fontWeight: '700' }}>
                    {p.priceChange24h >= 0 ? '+' : ''}
                    {p.priceChange24h.toFixed(1)}%
                  </Text>
                </View>
              </View>
              <View style={styles.metaRow}>
                <Text style={S.label}>Liq ${formatCompactNumber(p.reserveUsd)}</Text>
                <Text style={S.label}>Vol ${formatCompactNumber(p.volume24hUsd)}</Text>
                <Text style={[S.label, p.reserveUsd < 50_000 && { color: C.red }]}>
                  {p.reserveUsd < 50_000 ? 'THIN LIQUIDITY' : 'X-Ray →'}
                </Text>
              </View>
            </Pressable>
          ))
        )}

        <CoinGeckoAttribution />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  skrCard: { borderColor: C.purple, backgroundColor: '#130E22' },
  skrBadge: { color: '#C9A6FF', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  price: { color: C.text, fontSize: 17, fontWeight: '800' },
  icon: { width: 34, height: 34, borderRadius: 17 },
  watchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 6 },
  rowTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  segment: {
    flexDirection: 'row',
    backgroundColor: C.cardAlt,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: C.border,
  },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  segActive: { backgroundColor: '#1D2B3F' },
  segText: { color: C.textDim, fontSize: 12, fontWeight: '700' },
  poolCard: {
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: C.border,
    gap: 8,
  },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between' },
})
