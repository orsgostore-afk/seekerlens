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
import Snackbar from 'react-native-snackbar'
import { CoinGeckoAttribution } from '@/components/seekerlens/coingecko-attribution'
import { OhlcvChart } from '@/components/seekerlens/ohlcv-chart'
import { C, S, gradeColor, levelColor } from '@/components/seekerlens/theme'
import { useCluster } from '@/components/cluster/cluster-provider'
import { ClusterNetwork } from '@/components/cluster/cluster-network'
import { prependReceipt, saveWatchlistItem } from '@/components/seekerlens/seeker-store'
import { ensureNotificationPermission } from '@/hooks/use-price-alerts'
import {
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
import { showError } from '@/utils/show-error'

const SWAP_PRESETS_SOL = [0.05, 0.1, 0.5]

export default function TokenXRayScreen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const [timeframe, setTimeframe] = useState<'minute' | 'hour' | 'day'>('hour')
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
    enabled: Boolean(token && mint && !isWsol),
    staleTime: 15_000,
    retry: 1,
  })

  // Tactile risk feedback: feel dangerous tokens before reading a single number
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
        title: `${token?.symbol} audit · ${verdict?.score}/100`,
        subtitle: `${verdict?.grade} · liq $${formatCompactNumber(token?.reserveUsd ?? 0)}`,
        clusterName: selectedCluster.name,
        explorerUrl: getExplorerUrl(`tx/${signature}`),
        createdAt: new Date().toISOString(),
      })
      Snackbar.show({
        text: airdroppedGas
          ? 'Auto-funded Devnet gas + anchored audit receipt on Solana ✓'
          : 'Audit receipt anchored on Solana ✓',
        duration: Snackbar.LENGTH_SHORT,
      })
    },
    onError: (err) => showError('Could not anchor audit', err),
  })

  const swapMutation = useMutation({
    mutationFn: async () => {
      if (!token || !jupQuote.data) throw new Error('Jupiter quote not ready')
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
            : `Simulated ${quote.inAmountSol} SOL → ${formatCompactNumber(quote.outAmountUi)} ${token?.symbol}`,
        subtitle: `Route: ${quote.routeLabels.join(' → ')}`,
        clusterName: selectedCluster.name,
        explorerUrl: getExplorerUrl(`tx/${signature}`),
        createdAt: new Date().toISOString(),
      })
      Snackbar.show({
        text:
          mode === 'MAINNET_JUPITER'
            ? 'Jupiter swap confirmed on Solana Mainnet ✓'
            : 'Jupiter-quoted swap simulation anchored on Devnet ✓',
        duration: Snackbar.LENGTH_SHORT,
      })
    },
    onError: (err) => showError('Swap execution failed', err),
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
    Snackbar.show({
      text: granted
        ? `Watching ${token.symbol}: alert at +10% (${formatUsdPrice(token.priceUsd * 1.1)}) or -30% liquidity`
        : 'Saved to watchlist — enable notifications to receive alerts',
      duration: Snackbar.LENGTH_LONG,
    })
  }

  async function handleShareReport() {
    if (!token || !verdict) return
    await Share.share({
      message: [
        `SeekerLens X-Ray: ${token.name} (${token.symbol})`,
        `Safety Verdict: ${verdict.score}/100 (${verdict.grade})`,
        `Price: ${formatUsdPrice(token.priceUsd)} | DEX Liquidity: $${formatCompactNumber(token.reserveUsd)}`,
        `Mint: ${token.address}`,
        `Data provided by CoinGecko · Verified on Solana Seeker`,
      ].join('\n'),
    })
  }

  return (
    <SafeAreaView style={S.screen} edges={['top']}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={22} color={C.text} />
        </Pressable>
        <Text style={S.h2}>Token X-Ray</Text>
        <View style={S.row}>
          {token && verdict && (
            <Pressable onPress={() => void handleShareReport()} hitSlop={10} style={styles.backBtn}>
              <MaterialIcons name="ios-share" size={20} color={C.green} />
            </Pressable>
          )}
          <Pressable onPress={() => void xray.refetch()} hitSlop={12} style={styles.backBtn}>
            <MaterialIcons name="refresh" size={22} color={C.text} />
          </Pressable>
        </View>
      </View>

      {xray.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={C.green} size="large" />
          <Text style={S.dim}>Cross-checking CoinGecko DEX pools, trade tape & Solana mint authorities…</Text>
        </View>
      ) : xray.isError || !token || !verdict ? (
        <View style={styles.center}>
          {audit.data?.isWalletAccount ? (
            <View style={[S.card, { borderColor: C.purple, alignItems: 'center', width: '100%' }]}>
              <MaterialIcons name="account-balance-wallet" size={42} color={C.purple} />
              <Text style={S.h2}>Solana Wallet Address Detected</Text>
              <Text style={[S.dim, { textAlign: 'center' }]}>
                This QR code points to a Solana wallet rather than an SPL token mint. Inspect its full portfolio
                valuation and token rug-hygiene score instead.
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
                <Text style={S.btnPrimaryText}>Inspect Wallet Portfolio & Hygiene →</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <MaterialIcons name="error-outline" size={40} color={C.red} />
              <Text style={[S.body, { textAlign: 'center' }]}>
                {xray.error instanceof Error
                  ? xray.error.message
                  : 'Token not found on CoinGecko Solana DEX index.'}
              </Text>
              <Text style={S.mono}>{String(mint)}</Text>
              <Pressable
                style={[S.btnGhost, { paddingHorizontal: 24 }]}
                onPress={() => void xray.refetch()}
              >
                <Text style={S.btnGhostText}>Retry</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <ScrollView contentContainerStyle={S.scroll}>
          {/* Identity */}
          <View style={S.row}>
            {token.imageUrl ? (
              <Image source={{ uri: token.imageUrl }} style={styles.logo} />
            ) : (
              <View style={[styles.logo, { backgroundColor: C.cardAlt }]} />
            )}
            <View style={{ flex: 1 }}>
              <Text style={S.h1} numberOfLines={1}>
                {token.symbol}
              </Text>
              <Text style={S.dim} numberOfLines={1}>
                {token.name} · {ellipsify(token.address, 6)}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.price}>{formatUsdPrice(token.priceUsd)}</Text>
              <Text style={S.label}>FDV ${formatCompactNumber(token.fdvUsd)}</Text>
            </View>
          </View>

          {/* Verdict */}
          <View style={[S.card, { borderColor: gradeColor(verdict.grade) }]}>
            <View style={S.between}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.grade, { color: gradeColor(verdict.grade) }]}>
                  {verdict.grade.replace('_', ' ')}
                </Text>
                <Text style={S.body}>{verdict.headline}</Text>
              </View>
              <View style={[styles.scoreRing, { borderColor: gradeColor(verdict.grade) }]}>
                <Text style={[styles.scoreNum, { color: gradeColor(verdict.grade) }]}>
                  {verdict.score}
                </Text>
                <Text style={styles.scoreOf}>/100</Text>
              </View>
            </View>
            <View style={styles.impactRow}>
              <ImpactCell label="Est. impact on $100 buy" value={verdict.impact100UsdPct} />
              <ImpactCell label="Est. impact on $1,000 buy" value={verdict.impact1000UsdPct} />
            </View>
            {token.gtScore != null && (
              <Text style={S.label}>
                CoinGecko GT Score {token.gtScore.toFixed(1)} blended with live Solana RPC authority & trade-tape forensics
              </Text>
            )}
          </View>

          {/* Signals */}
          <View style={S.card}>
            <Text style={S.h2}>Risk & authority signals</Text>
            {verdict.signals.map((sig) => (
              <View key={sig.label} style={styles.signalRow}>
                <View style={[styles.signalDot, { backgroundColor: levelColor(sig.level) }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.signalTitle}>{sig.label}</Text>
                  <Text style={S.dim}>{sig.detail}</Text>
                </View>
              </View>
            ))}
            {audit.data?.exists && (
              <Text style={S.mono}>
                On-chain: {audit.data.program} · decimals {audit.data.decimals ?? '?'} · mint auth{' '}
                {audit.data.mintAuthority ? ellipsify(audit.data.mintAuthority, 4) : 'revoked'} · freeze{' '}
                {audit.data.freezeAuthority ? ellipsify(audit.data.freezeAuthority, 4) : 'revoked'}
              </Text>
            )}
          </View>

          <OhlcvChart
            candles={token.ohlcv}
            timeframe={timeframe}
            onChangeTimeframe={setTimeframe}
          />

          {/* Forensic On-Chain Trade Tape & Sell Pressure */}
          {token.tradeForensics && (
            <View style={S.card}>
              <View style={S.between}>
                <Text style={S.h2}>Forensic DEX trade tape</Text>
                <Text style={S.label}>
                  {token.tradeForensics.uniqueTraders} wallets / {token.tradeForensics.sampledTrades} swaps
                </Text>
              </View>

              <View style={styles.pressureTrack}>
                <View
                  style={[
                    styles.buyBar,
                    {
                      flex: Math.max(5, 100 - token.tradeForensics.sellPressurePct),
                    },
                  ]}
                />
                <View
                  style={[
                    styles.sellBar,
                    {
                      flex: Math.max(5, token.tradeForensics.sellPressurePct),
                    },
                  ]}
                />
              </View>

              <View style={S.between}>
                <Text style={{ color: C.green, fontSize: 12, fontWeight: '700' }}>
                  Buys ${(token.tradeForensics.buyVolumeUsd || 0).toLocaleString()} (
                  {(100 - token.tradeForensics.sellPressurePct).toFixed(0)}%)
                </Text>
                <Text style={{ color: C.red, fontSize: 12, fontWeight: '700' }}>
                  Sells ${(token.tradeForensics.sellVolumeUsd || 0).toLocaleString()} (
                  {token.tradeForensics.sellPressurePct.toFixed(0)}%)
                </Text>
              </View>

              {token.tradeForensics.recentTrades.slice(0, 5).map((tr, idx) => (
                <View key={`${tr.txHash}-${idx}`} style={styles.tradeRow}>
                  <Text
                    style={[
                      styles.tradeSide,
                      { color: tr.kind === 'buy' ? C.green : C.red },
                    ]}
                  >
                    {tr.kind.toUpperCase()}
                  </Text>
                  <Text style={[S.body, { flex: 1 }]}>
                    ${formatCompactNumber(tr.volumeUsd)} ({formatCompactNumber(tr.tokenAmount)}{' '}
                    {token.symbol})
                  </Text>
                  <Text style={S.mono}>{tr.maker ? ellipsify(tr.maker, 4) : 'DEX'}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Native In-App Jupiter Quote & MWA Swap */}
          {!isWsol && (
            <View style={[S.card, { borderColor: '#253854' }]}>
              <View style={S.between}>
                <View>
                  <Text style={styles.jupBadge}>IN-APP MWA SWAP · JUPITER ROUTER</Text>
                  <Text style={S.h2}>Quick Buy {token.symbol}</Text>
                </View>
                <Text style={S.label}>{isDevnet ? 'Devnet Sim Mode' : 'Mainnet Live'}</Text>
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
                    <Text style={S.dim}>Estimated receive</Text>
                    <Text style={[S.h2, { color: C.green }]}>
                      ≈ {formatCompactNumber(jupQuote.data.outAmountUi)} {token.symbol}
                    </Text>
                  </View>
                  <View style={S.between}>
                    <Text style={S.label}>Best route</Text>
                    <Text style={S.label}>{jupQuote.data.routeLabels.slice(0, 3).join(' → ')}</Text>
                  </View>
                  <View style={S.between}>
                    <Text style={S.label}>Route price impact</Text>
                    <Text style={S.label}>
                      {jupQuote.data.priceImpactPct < 0.01
                        ? '<0.01%'
                        : `${jupQuote.data.priceImpactPct.toFixed(2)}%`}{' '}
                      · 1.0% max slippage
                    </Text>
                  </View>
                </View>
              ) : (
                <Text style={S.label}>Live Jupiter route quote temporarily unavailable.</Text>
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
                      ? `Connect MWA & Swap ${swapSolAmount} SOL`
                      : isDevnet
                        ? `Sign ${swapSolAmount} SOL Swap Simulation (Devnet MWA)`
                        : `Swap ${swapSolAmount} SOL → ${token.symbol} (Mainnet MWA)`}
                  </Text>
                )}
              </Pressable>

              {lastSwapSig && (
                <Pressable onPress={() => void Linking.openURL(getExplorerUrl(`tx/${lastSwapSig}`))}>
                  <Text style={[S.mono, { color: C.green }]}>
                    ✓ Swap tx {ellipsify(lastSwapSig, 8)} — view on Solana Explorer ↗
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          {/* Market depth */}
          <View style={S.card}>
            <Text style={S.h2}>DEX liquidity pools</Text>
            <StatRow
              label="Total DEX reserve"
              value={`$${formatCompactNumber(token.reserveUsd)}`}
            />
            <StatRow label="24h DEX volume" value={`$${formatCompactNumber(token.volume24hUsd)}`} />
            {token.holdersCount != null && (
              <StatRow label="On-chain holders" value={token.holdersCount.toLocaleString()} />
            )}
            {token.topPools.map((p) => (
              <View key={p.address} style={styles.poolRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.signalTitle} numberOfLines={1}>
                    {p.name}
                  </Text>
                  <Text style={S.label}>
                    {p.buys24h} buys / {p.sells24h} sells 24h
                    {p.poolCreatedAt
                      ? ` · created ${new Date(p.poolCreatedAt).toLocaleDateString()}`
                      : ''}
                  </Text>
                </View>
                <Text style={styles.signalTitle}>${formatCompactNumber(p.reserveUsd)}</Text>
              </View>
            ))}
          </View>

          {/* On-Chain Safety Receipt & Alerts */}
          <View style={{ gap: 10 }}>
            <Pressable
              style={[S.btnGhost, anchorMutation.isPending && { opacity: 0.6 }]}
              disabled={anchorMutation.isPending}
              onPress={() => anchorMutation.mutate()}
            >
              {anchorMutation.isPending ? (
                <ActivityIndicator color={C.green} />
              ) : (
                <Text style={[S.btnGhostText, { color: C.green }]}>
                  {account
                    ? `🛡️ Anchor Safety Audit Receipt on ${selectedCluster.name} (MWA)`
                    : '🛡️ Connect Wallet & Anchor Safety Audit On-Chain'}
                </Text>
              )}
            </Pressable>
            {lastAuditSig && (
              <Pressable onPress={() => void Linking.openURL(getExplorerUrl(`tx/${lastAuditSig}`))}>
                <Text style={[S.mono, { color: C.green }]}>
                  ✓ Audit receipt tx {ellipsify(lastAuditSig, 8)} — view on Explorer ↗
                </Text>
              </Pressable>
            )}
            <View style={S.row}>
              <Pressable style={[S.btnGhost, { flex: 1 }]} onPress={() => void handleWatch()}>
                <Text style={S.btnGhostText}>🔔 Watch & alert</Text>
              </Pressable>
              <Pressable style={[S.btnGhost, { flex: 1 }]} onPress={() => void handleShareReport()}>
                <Text style={S.btnGhostText}>📤 Share X-Ray</Text>
              </Pressable>
            </View>
          </View>

          <CoinGeckoAttribution />
          <Text style={S.label}>
            Not financial advice. Safety scores combine CoinGecko on-chain DEX data with live Solana RPC checks.
          </Text>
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
  logo: { width: 48, height: 48, borderRadius: 24 },
  price: { color: C.text, fontSize: 18, fontWeight: '800' },
  grade: { fontSize: 20, fontWeight: '900', letterSpacing: 0.5 },
  scoreRing: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreNum: { fontSize: 26, fontWeight: '900' },
  scoreOf: { color: C.textDim, fontSize: 10, fontWeight: '700', marginTop: -4 },
  impactRow: { flexDirection: 'row', gap: 10 },
  impactCell: { flex: 1, backgroundColor: C.cardAlt, borderRadius: 12, padding: 10, gap: 2 },
  impactVal: { fontSize: 18, fontWeight: '800' },
  signalRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  signalDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  signalTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  pressureTrack: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 6,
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
  tradeSide: { width: 38, fontSize: 11, fontWeight: '800' },
  jupBadge: { color: C.green, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  quoteBox: {
    backgroundColor: C.cardAlt,
    borderRadius: 12,
    padding: 12,
    gap: 5,
    borderWidth: 1,
    borderColor: C.border,
  },
  poolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
})
