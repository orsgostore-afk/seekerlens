import React, { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { CoinGeckoAttribution } from '@/components/seekerlens/coingecko-attribution'
import { OhlcvChart } from '@/components/seekerlens/ohlcv-chart'
import { C, S, gradeColor, levelColor } from '@/components/seekerlens/theme'
import { useCluster } from '@/components/cluster/cluster-provider'
import { ClusterNetwork } from '@/components/cluster/cluster-network'
import { prependReceipt, saveWatchlistItem } from '@/components/seekerlens/seeker-store'
import { ensureNotificationPermission } from '@/hooks/use-price-alerts'
import {
  SafetyVerdict,
  computeSafetyVerdict,
  fetchTokenXRay,
  formatCompactNumber,
  formatUsdPrice,
} from '@/services/coingecko-service'
import {
  buildInAppSwapTx,
  buildSafetyAuditMemoTx,
  fetchJupiterSwapQuote,
  fetchOnChainMintAudit,
} from '@/services/solana-mwa-actions'
import { ellipsify } from '@/utils/ellipsify'
import { showToast } from '@/utils/notify'
import { showError } from '@/utils/show-error'

const SWAP_PRESETS_SOL = [0.05, 0.1, 0.5]
type DetailTab = 'checklist' | 'swap' | 'orderflow'

function humanGradeLabel(grade: SafetyVerdict['grade']) {
  if (grade === 'SAFE') return 'Low risk'
  if (grade === 'CAUTION') return 'Needs review'
  return 'High risk'
}

export default function TokenXRayScreen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const [timeframe, setTimeframe] = useState<'minute' | 'hour' | 'day'>('hour')
  const [panel, setPanel] = useState<DetailTab>('checklist')
  const [swapSolAmount, setSwapSolAmount] = useState<number>(0.1)
  const { account, connect, connection, signAndSendTransaction } = useMobileWallet()
  const { selectedCluster, getExplorerUrl } = useCluster()
  const [lastAuditSig, setLastAuditSig] = useState<string | null>(null)
  const [lastSwapSig, setLastSwapSig] = useState<string | null>(null)
  const hapticFired = useRef(false)

  const xray = useQuery({
    queryKey: ['xray', mint, timeframe],
    queryFn: () => fetchTokenXRay(String(mint), timeframe),
    enabled: Boolean(mint),
    staleTime: 20_000,
    retry: 1,
  })

  const audit = useQuery({
    queryKey: ['mint-audit', mint],
    queryFn: () => fetchOnChainMintAudit(String(mint)),
    enabled: Boolean(mint),
    staleTime: 120_000,
  })

  const token = xray.data?.token
  const tokenDecimals = audit.data?.decimals ?? token?.decimals ?? 6
  const verdict = token ? computeSafetyVerdict(token, audit.data ?? null) : null
  const isWsol = mint === 'So11111111111111111111111111111111111111112'
  const isDevnet = selectedCluster.network === ClusterNetwork.Devnet

  const jupQuote = useQuery({
    queryKey: ['jup-quote', mint, tokenDecimals, swapSolAmount],
    queryFn: () =>
      fetchJupiterSwapQuote({
        outputMint: String(mint),
        outputDecimals: tokenDecimals,
        solAmount: swapSolAmount,
      }),
    enabled: Boolean(token && mint && !isWsol && panel === 'swap'),
    staleTime: 15_000,
    retry: 1,
  })

  useEffect(() => {
    if (!verdict || hapticFired.current || audit.isLoading) return
    hapticFired.current = true
    const type =
      verdict.grade === 'SAFE'
        ? Haptics.NotificationFeedbackType.Success
        : verdict.grade === 'CAUTION'
          ? Haptics.NotificationFeedbackType.Warning
          : Haptics.NotificationFeedbackType.Error
    void Haptics.notificationAsync(type)
  }, [verdict, audit.isLoading])

  const anchorMutation = useMutation({
    mutationFn: async () => {
      const activeAccount = account ?? (await connect())
      if (!activeAccount || !token || !verdict) throw new Error('Wallet connection cancelled')
      const built = await buildSafetyAuditMemoTx({
        payer: activeAccount.publicKey,
        tokenSymbol: token.symbol,
        mintAddress: token.address,
        safetyScore: verdict.score,
        priceUsd: token.priceUsd,
        reserveUsd: token.reserveUsd,
        connection,
      })
      const signature = (await signAndSendTransaction(
        built.transaction,
        built.minContextSlot,
      )) as unknown as string
      await connection.confirmTransaction({ signature, ...built.latestBlockhash }, 'confirmed')
      return { signature, airdroppedGas: built.airdroppedGas }
    },
    onSuccess: async ({ signature, airdroppedGas }) => {
      setLastAuditSig(signature)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await prependReceipt({
        signature,
        kind: 'SAFETY_AUDIT',
        title: `${token?.symbol} check · ${verdict?.score}/100`,
        subtitle: `${humanGradeLabel(verdict?.grade ?? 'CAUTION')} · liq $${formatCompactNumber(token?.reserveUsd ?? 0)}`,
        clusterName: selectedCluster.name,
        explorerUrl: getExplorerUrl(`tx/${signature}`),
        createdAt: new Date().toISOString(),
      })
      showToast(
        airdroppedGas
          ? 'Funded Devnet gas and saved note on Solana'
          : 'Saved check receipt on Solana',
      )
    },
    onError: (err) => showError('Could not save on-chain receipt', err),
  })

  const swapMutation = useMutation({
    mutationFn: async () => {
      if (!token || !jupQuote.data) throw new Error('Quote not ready')
      const activeAccount = account ?? (await connect())
      if (!activeAccount) throw new Error('Wallet connection cancelled')

      const built = await buildInAppSwapTx({
        payer: activeAccount.publicKey,
        tokenSymbol: token.symbol,
        quote: jupQuote.data,
        connection,
      })
      const signature = (await signAndSendTransaction(
        built.transaction,
        built.minContextSlot,
      )) as unknown as string
      await connection.confirmTransaction({ signature, ...built.latestBlockhash }, 'confirmed')
      return { signature, mode: built.mode, quote: jupQuote.data }
    },
    onSuccess: async ({ signature, mode, quote }) => {
      setLastSwapSig(signature)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await prependReceipt({
        signature,
        kind: 'JUPITER_SWAP',
        title:
          mode === 'MAINNET_JUPITER'
            ? `Swapped ${quote.inAmountSol} SOL → ${formatCompactNumber(quote.outAmountUi)} ${token?.symbol}`
            : `Devnet swap test ${quote.inAmountSol} SOL → ${formatCompactNumber(quote.outAmountUi)} ${token?.symbol}`,
        subtitle: `via ${quote.routeLabels.join(' → ')}`,
        clusterName: selectedCluster.name,
        explorerUrl: getExplorerUrl(`tx/${signature}`),
        createdAt: new Date().toISOString(),
      })
      showToast(
        mode === 'MAINNET_JUPITER'
          ? 'Swap confirmed on Solana'
          : 'Devnet test swap recorded on-chain',
      )
    },
    onError: (err) => showError('Swap failed', err),
  })

  async function handleWatch() {
    if (!token) return
    const granted = await ensureNotificationPermission()
    await saveWatchlistItem({
      mintAddress: token.address,
      symbol: token.symbol,
      name: token.name,
      entryPriceUsd: token.priceUsd,
      targetAboveUsd: token.priceUsd * 1.1,
      minLiquidityUsd: token.reserveUsd * 0.7,
      addedAt: new Date().toISOString(),
    })
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    showToast(
      granted
        ? `Alert set for ${token.symbol} (+10% price or -30% liquidity)`
        : 'Saved to watchlist — enable notifications for push alerts',
      true,
    )
  }

  async function handleShareReport() {
    if (!token || !verdict) return
    await Share.share({
      message: [
        `${token.name} (${token.symbol}) — ${humanGradeLabel(verdict.grade)} (${verdict.score}/100)`,
        `Price: ${formatUsdPrice(token.priceUsd)} · Pool depth: $${formatCompactNumber(token.reserveUsd)}`,
        `Mint: ${token.address}`,
      ].join('\n'),
    })
  }

  return (
    <SafeAreaView style={S.screen} edges={['top']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={22} color={C.text} />
        </Pressable>
        <Text style={S.h2}>{token ? token.symbol : 'Token check'}</Text>
        <View style={S.row}>
          {token && verdict && (
            <Pressable onPress={() => void handleShareReport()} hitSlop={10} style={styles.backBtn}>
              <MaterialIcons name="ios-share" size={20} color={C.textDim} />
            </Pressable>
          )}
          <Pressable onPress={() => void xray.refetch()} hitSlop={12} style={styles.backBtn}>
            <MaterialIcons name="refresh" size={21} color={C.textDim} />
          </Pressable>
        </View>
      </View>

      {xray.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={C.green} size="large" />
          <Text style={S.dim}>Checking DEX pools and mint authorities…</Text>
        </View>
      ) : xray.isError || !token || !verdict ? (
        <View style={styles.center}>
          {audit.data?.isWalletAccount ? (
            <View style={[S.card, { borderColor: C.border, alignItems: 'center', width: '100%' }]}>
              <MaterialIcons name="account-balance-wallet" size={38} color={C.green} />
              <Text style={S.h2}>Wallet address</Text>
              <Text style={[S.dim, { textAlign: 'center' }]}>
                This QR code is a personal Solana wallet, not a token mint. Open wallet view to check its balances and
                illiquid holdings.
              </Text>
              <Text style={S.mono}>{String(mint)}</Text>
              <Pressable
                style={[S.btnPrimary, { width: '100%', marginTop: 6 }]}
                onPress={() =>
                  router.replace({
                    pathname: '/(tabs)/settings',
                    params: { inspectWallet: String(mint) },
                  })
                }
              >
                <Text style={S.btnPrimaryText}>View wallet holdings</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <MaterialIcons name="error-outline" size={38} color={C.red} />
              <Text style={[S.body, { textAlign: 'center' }]}>
                {xray.error instanceof Error
                  ? xray.error.message
                  : 'No active Solana DEX pool found for this address.'}
              </Text>
              <Text style={S.mono}>{String(mint)}</Text>
              <Pressable
                style={[S.btnGhost, { paddingHorizontal: 24 }]}
                onPress={() => void xray.refetch()}
              >
                <Text style={S.btnGhostText}>Try again</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <ScrollView contentContainerStyle={S.scroll}>
          {/* 1. Compact Header */}
          <View style={S.row}>
            {token.imageUrl ? (
              <Image source={{ uri: token.imageUrl }} style={styles.logo} />
            ) : (
              <View style={[styles.logo, { backgroundColor: C.cardAlt }]} />
            )}
            <View style={{ flex: 1 }}>
              <Text style={S.h1} numberOfLines={1}>
                {token.name}
              </Text>
              <Text style={S.dim} numberOfLines={1}>
                {token.symbol} · {ellipsify(token.address, 5)}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.price}>{formatUsdPrice(token.priceUsd)}</Text>
              <Text style={S.label}>Liq ${formatCompactNumber(token.reserveUsd)}</Text>
            </View>
          </View>

          {/* 2. Decision Summary Strip */}
          <View style={[S.card, { borderColor: gradeColor(verdict.grade) }]}>
            <View style={S.between}>
              <View style={{ flex: 1, gap: 3, paddingRight: 10 }}>
                <Text style={[styles.grade, { color: gradeColor(verdict.grade) }]}>
                  {humanGradeLabel(verdict.grade)}
                </Text>
                <Text style={S.body}>{verdict.headline}</Text>
              </View>
              <View style={[styles.scoreBadge, { borderColor: gradeColor(verdict.grade) }]}>
                <Text style={[styles.scoreNum, { color: gradeColor(verdict.grade) }]}>
                  {verdict.score}
                </Text>
              </View>
            </View>
            <View style={styles.impactRow}>
              <ImpactCell label="Slippage on $100" value={verdict.impact100UsdPct} />
              <ImpactCell label="Slippage on $1,000" value={verdict.impact1000UsdPct} />
            </View>
          </View>

          {/* 3. Price Chart */}
          <OhlcvChart
            candles={token.ohlcv}
            timeframe={timeframe}
            volume24hUsd={token.volume24hUsd}
            onChangeTimeframe={setTimeframe}
          />

          {/* 4. Focused Sub-View Switcher (eliminates 6-card scroll fatigue) */}
          <View style={styles.segment}>
            {(
              [
                { key: 'checklist', label: 'Checklist' },
                { key: 'orderflow', label: 'Recent trades' },
                ...(!isWsol ? [{ key: 'swap', label: 'Quick swap' }] : []),
              ] as { key: DetailTab; label: string }[]
            ).map((item) => {
              const active = panel === item.key
              return (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    void Haptics.selectionAsync()
                    setPanel(item.key)
                  }}
                  style={[styles.segBtn, active && styles.segActive]}
                >
                  <Text style={[styles.segText, active && { color: C.text }]}>{item.label}</Text>
                </Pressable>
              )
            })}
          </View>

          {/* Panel A: Checklist & Pools */}
          {panel === 'checklist' && (
            <View style={S.card}>
              {verdict.signals.map((sig) => (
                <View key={sig.label} style={styles.signalRow}>
                  <View style={[styles.signalDot, { backgroundColor: levelColor(sig.level) }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.signalTitle}>{sig.label}</Text>
                    <Text style={S.dim}>{sig.detail}</Text>
                  </View>
                </View>
              ))}

              <View style={styles.divider} />
              <StatRow label="24h DEX volume" value={`$${formatCompactNumber(token.volume24hUsd)}`} />
              <StatRow label="Fully diluted value" value={`$${formatCompactNumber(token.fdvUsd)}`} />
              {token.holdersCount != null && (
                <StatRow label="Holders" value={token.holdersCount.toLocaleString()} />
              )}
              {audit.data?.exists && (
                <StatRow
                  label="Contract authorities"
                  value={`Mint ${audit.data.mintAuthority ? 'active' : 'locked'} · Freeze ${audit.data.freezeAuthority ? 'active' : 'locked'}`}
                />
              )}
            </View>
          )}

          {/* Panel B: Orderflow & Pools */}
          {panel === 'orderflow' && (
            <View style={S.card}>
              {token.tradeForensics ? (
                <>
                  <View style={S.between}>
                    <Text style={S.h2}>Last {token.tradeForensics.sampledTrades} swaps</Text>
                    <Text style={S.label}>
                      {token.tradeForensics.uniqueTraders} unique wallets
                    </Text>
                  </View>

                  <View style={styles.pressureTrack}>
                    <View
                      style={[
                        styles.buyBar,
                        { flex: Math.max(4, 100 - token.tradeForensics.sellPressurePct) },
                      ]}
                    />
                    <View
                      style={[
                        styles.sellBar,
                        { flex: Math.max(4, token.tradeForensics.sellPressurePct) },
                      ]}
                    />
                  </View>

                  <View style={S.between}>
                    <Text style={{ color: C.green, fontSize: 12, fontWeight: '700' }}>
                      Bought ${formatCompactNumber(token.tradeForensics.buyVolumeUsd)} (
                      {(100 - token.tradeForensics.sellPressurePct).toFixed(0)}%)
                    </Text>
                    <Text style={{ color: C.red, fontSize: 12, fontWeight: '700' }}>
                      Sold ${formatCompactNumber(token.tradeForensics.sellVolumeUsd)} (
                      {token.tradeForensics.sellPressurePct.toFixed(0)}%)
                    </Text>
                  </View>

                  {token.tradeForensics.recentTrades.slice(0, 6).map((tr, idx) => (
                    <View key={`${tr.txHash}-${idx}`} style={styles.tradeRow}>
                      <Text
                        style={[
                          styles.tradeSide,
                          { color: tr.kind === 'buy' ? C.green : C.red },
                        ]}
                      >
                        {tr.kind === 'buy' ? 'Buy' : 'Sell'}
                      </Text>
                      <Text style={[S.body, { flex: 1 }]}>
                        ${formatCompactNumber(tr.volumeUsd)} · {formatCompactNumber(tr.tokenAmount)}{' '}
                        {token.symbol}
                      </Text>
                      <Text style={S.mono}>{tr.maker ? ellipsify(tr.maker, 4) : 'DEX'}</Text>
                    </View>
                  ))}
                </>
              ) : (
                <Text style={S.dim}>No recent swaps recorded on the primary DEX pool.</Text>
              )}

              {token.topPools.length > 0 && (
                <>
                  <View style={styles.divider} />
                  <Text style={S.label}>Active pools</Text>
                  {token.topPools.slice(0, 3).map((p) => (
                    <View key={p.address} style={S.between}>
                      <Text style={S.body} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={S.dim}>${formatCompactNumber(p.reserveUsd)} depth</Text>
                    </View>
                  ))}
                </>
              )}
            </View>
          )}

          {/* Panel C: Quick Swap */}
          {panel === 'swap' && !isWsol && (
            <View style={S.card}>
              <View style={S.between}>
                <Text style={S.h2}>Swap SOL to {token.symbol}</Text>
                <Text style={S.label}>
                  {isDevnet ? 'Devnet test · Jupiter quote' : 'Jupiter router'}
                </Text>
              </View>

              <View style={S.row}>
                {SWAP_PRESETS_SOL.map((amt) => {
                  const active = swapSolAmount === amt
                  return (
                    <Pressable
                      key={amt}
                      onPress={() => {
                        void Haptics.selectionAsync()
                        setSwapSolAmount(amt)
                      }}
                      style={[
                        S.chip,
                        { flex: 1, alignItems: 'center' },
                        active && { borderColor: C.green, backgroundColor: '#0E2219' },
                      ]}
                    >
                      <Text style={[S.chipText, active && { color: C.green }]}>{amt} SOL</Text>
                    </Pressable>
                  )
                })}
              </View>

              {jupQuote.isLoading ? (
                <ActivityIndicator color={C.green} />
              ) : jupQuote.data ? (
                <View style={styles.quoteBox}>
                  <View style={S.between}>
                    <Text style={S.dim}>You receive</Text>
                    <Text style={[S.h2, { color: C.green }]}>
                      ≈ {formatCompactNumber(jupQuote.data.outAmountUi)} {token.symbol}
                    </Text>
                  </View>
                  <View style={S.between}>
                    <Text style={S.label}>Route</Text>
                    <Text style={S.label}>{jupQuote.data.routeLabels.slice(0, 2).join(' → ')}</Text>
                  </View>
                  <View style={S.between}>
                    <Text style={S.label}>Price impact</Text>
                    <Text style={S.label}>
                      {jupQuote.data.priceImpactPct < 0.01
                        ? '<0.01%'
                        : `${jupQuote.data.priceImpactPct.toFixed(2)}%`}
                    </Text>
                  </View>
                </View>
              ) : (
                <Text style={S.label}>Route quote unavailable right now.</Text>
              )}

              <Pressable
                style={[
                  S.btnPrimary,
                  (swapMutation.isPending || !jupQuote.data) && { opacity: 0.6 },
                ]}
                disabled={swapMutation.isPending || !jupQuote.data}
                onPress={() => swapMutation.mutate()}
              >
                {swapMutation.isPending ? (
                  <ActivityIndicator color="#04110B" />
                ) : (
                  <Text style={S.btnPrimaryText}>
                    {!account
                      ? `Connect wallet to swap ${swapSolAmount} SOL`
                      : isDevnet
                        ? `Test ${swapSolAmount} SOL swap on Devnet`
                        : `Swap ${swapSolAmount} SOL for ${token.symbol}`}
                  </Text>
                )}
              </Pressable>

              {lastSwapSig && (
                <Pressable onPress={() => void Linking.openURL(getExplorerUrl(`tx/${lastSwapSig}`))}>
                  <Text style={[S.mono, { color: C.green }]}>
                    Confirmed {ellipsify(lastSwapSig, 8)} · View on Explorer ↗
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          {/* Secondary Utility Actions (Clean vector icons, zero emoji clutter) */}
          <View style={S.row}>
            <Pressable
              style={[S.btnGhost, { flex: 1, flexDirection: 'row', gap: 6 }]}
              onPress={() => void handleWatch()}
            >
              <MaterialIcons name="notifications-none" size={17} color={C.text} />
              <Text style={S.btnGhostText}>Price alert</Text>
            </Pressable>
            <Pressable
              style={[
                S.btnGhost,
                { flex: 1, flexDirection: 'row', gap: 6 },
                anchorMutation.isPending && { opacity: 0.6 },
              ]}
              disabled={anchorMutation.isPending}
              onPress={() => anchorMutation.mutate()}
            >
              {anchorMutation.isPending ? (
                <ActivityIndicator size="small" color={C.green} />
              ) : (
                <>
                  <MaterialIcons name="verified" size={17} color={C.green} />
                  <Text style={S.btnGhostText}>Save on-chain</Text>
                </>
              )}
            </Pressable>
          </View>

          {lastAuditSig && (
            <Pressable onPress={() => void Linking.openURL(getExplorerUrl(`tx/${lastAuditSig}`))}>
              <Text style={[S.mono, { color: C.green }]}>
                Saved {ellipsify(lastAuditSig, 8)} on {selectedCluster.name} · Explorer ↗
              </Text>
            </Pressable>
          )}

          <CoinGeckoAttribution />
        </ScrollView>
      )}
    </SafeAreaView>
  )
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={S.between}>
      <Text style={S.dim}>{label}</Text>
      <Text style={styles.signalTitle}>{value}</Text>
    </View>
  )
}

function ImpactCell({ label, value }: { label: string; value: number }) {
  const color = value < 1 ? C.green : value < 5 ? C.amber : C.red
  return (
    <View style={styles.impactCell}>
      <Text style={[styles.impactVal, { color }]}>
        {value < 0.01 ? '<0.01' : value.toFixed(2)}%
      </Text>
      <Text style={S.label}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1A2434',
  },
  backBtn: { padding: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  logo: { width: 44, height: 44, borderRadius: 22 },
  price: { color: C.text, fontSize: 18, fontWeight: '800' },
  grade: { fontSize: 17, fontWeight: '800' },
  scoreBadge: {
    width: 56,
    height: 56,
    borderRadius: 16,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardAlt,
  },
  scoreNum: { fontSize: 22, fontWeight: '900' },
  impactRow: { flexDirection: 'row', gap: 10 },
  impactCell: { flex: 1, backgroundColor: C.cardAlt, borderRadius: 10, padding: 10, gap: 2 },
  impactVal: { fontSize: 16, fontWeight: '800' },
  segment: {
    flexDirection: 'row',
    backgroundColor: C.cardAlt,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: C.border,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  segActive: { backgroundColor: '#1A2536' },
  segText: { color: C.textDim, fontSize: 13, fontWeight: '700' },
  signalRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  signalDot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  signalTitle: { color: C.text, fontSize: 14, fontWeight: '600' },
  divider: { height: 1, backgroundColor: C.border, marginVertical: 4 },
  pressureTrack: {
    flexDirection: 'row',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    gap: 2,
  },
  buyBar: { backgroundColor: C.green },
  sellBar: { backgroundColor: C.red },
  tradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#172233',
  },
  tradeSide: { width: 34, fontSize: 12, fontWeight: '700' },
  quoteBox: {
    backgroundColor: C.cardAlt,
    borderRadius: 12,
    padding: 12,
    gap: 5,
    borderWidth: 1,
    borderColor: C.border,
  },
})
