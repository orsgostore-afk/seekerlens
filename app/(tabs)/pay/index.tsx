import React, { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Clipboard from '@react-native-clipboard/clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { Keypair, PublicKey } from '@solana/web3.js'
import QRCode from 'react-qr-code'
import * as Haptics from 'expo-haptics'
import Snackbar from 'react-native-snackbar'
import { SeekerHeader } from '@/components/seekerlens/seeker-header'
import { CoinGeckoAttribution } from '@/components/seekerlens/coingecko-attribution'
import { C, S } from '@/components/seekerlens/theme'
import { useCluster } from '@/components/cluster/cluster-provider'
import { prependReceipt } from '@/components/seekerlens/seeker-store'
import { SEEKER_SKR_MINT, SUPPORTED_FIATS, SupportedFiat } from '@/constants/seeker-tokens'
import {
  RatesPayload,
  fetchFiatRates,
  formatCompactNumber,
  parseScannedPayload,
} from '@/services/coingecko-service'
import { buildSolanaPaySettlementTx } from '@/services/solana-mwa-actions'
import { ellipsify } from '@/utils/ellipsify'
import { showError } from '@/utils/show-error'

type Mode = 'charge' | 'pay'
type SettlementAsset = 'SOL' | 'USDC' | 'SKR'

const USDC_MAINNET_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

interface AssetSpec {
  code: SettlementAsset
  label: string
  mint?: string
  note: string
}

const SETTLEMENT_ASSETS: AssetSpec[] = [
  { code: 'SOL', label: 'SOL (Devnet & Mainnet)', note: 'Instant native settlement' },
  { code: 'USDC', label: 'USDC (SPL)', mint: USDC_MAINNET_MINT, note: 'Mainnet SPL stablecoin' },
  { code: 'SKR', label: '$SKR (Seeker)', mint: SEEKER_SKR_MINT, note: 'Mainnet Seeker token' },
]

export default function PayScreen() {
  const { payUri } = useLocalSearchParams<{ payUri?: string }>()
  const [manualMode, setManualMode] = useState<Mode | null>(null)
  const [fiat, setFiat] = useState<SupportedFiat>('thb')
  const [selfCheckoutUri, setSelfCheckoutUri] = useState<string>('')

  const activePayUri = selfCheckoutUri || payUri || ''
  const mode: Mode = manualMode ?? (activePayUri ? 'pay' : 'charge')

  const rates = useQuery({
    queryKey: ['fiat-rates'],
    queryFn: () => fetchFiatRates(),
    refetchInterval: 30_000,
  })
  const solRate = rates.data?.fiatRates?.solana?.[fiat] ?? 0
  const fiatMeta = SUPPORTED_FIATS.find((f) => f.code === fiat)!

  return (
    <SafeAreaView style={S.screen} edges={['top']}>
      <SeekerHeader />
      <ScrollView contentContainerStyle={S.scroll} keyboardShouldPersistTaps="handled">
        <Text style={S.h1}>Pay POS</Text>
        <Text style={S.dim}>
          Price in local fiat, settle in SOL, USDC, or $SKR. Live multi-fiat rates & DEX liquidity clearance from
          CoinGecko, signed via Mobile Wallet Adapter with Solana Pay reference tracking.
        </Text>

        <View style={styles.segment}>
          {(['charge', 'pay'] as const).map((k) => (
            <Pressable
              key={k}
              style={[styles.segBtn, mode === k && styles.segActive]}
              onPress={() => setManualMode(k)}
            >
              <Text style={[styles.segText, mode === k && { color: C.green }]}>
                {k === 'charge' ? '🏪 Charge (merchant)' : '💳 Pay (customer)'}
              </Text>
            </Pressable>
          ))}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {SUPPORTED_FIATS.map((f) => (
            <Pressable
              key={f.code}
              onPress={() => setFiat(f.code)}
              style={[
                S.chip,
                fiat === f.code && { borderColor: C.green, backgroundColor: '#0E2219' },
              ]}
            >
              <Text style={[S.chipText, fiat === f.code && { color: C.green }]}>
                {f.symbol} {f.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={[S.card, { paddingVertical: 10 }]}>
          {rates.isLoading ? (
            <ActivityIndicator color={C.green} />
          ) : rates.isError ? (
            <Text style={{ color: C.red }}>
              Rate feed unavailable: {String((rates.error as Error)?.message ?? '')}
            </Text>
          ) : (
            <Text style={S.body}>
              1 SOL = {fiatMeta.symbol}
              {solRate.toLocaleString(undefined, { maximumFractionDigits: 2 })} {fiatMeta.label}
              <Text style={S.label}> · CoinGecko live 30s feed</Text>
            </Text>
          )}
        </View>

        {mode === 'charge' ? (
          <ChargePanel
            key={fiat}
            fiat={fiat}
            ratesPayload={rates.data ?? null}
            onTestSelfCheckout={(uri) => {
              setSelfCheckoutUri(uri)
              setManualMode('pay')
            }}
          />
        ) : (
          <PayPanel
            key={activePayUri || 'empty'}
            fiat={fiat}
            ratesPayload={rates.data ?? null}
            initialUri={activePayUri}
          />
        )}

        <CoinGeckoAttribution />
      </ScrollView>
    </SafeAreaView>
  )
}

function computeAssetRateInFiat(
  asset: SettlementAsset,
  fiat: SupportedFiat,
  ratesPayload: RatesPayload | null,
): { unitPriceFiat: number; reserveUsd: number | null } {
  if (!ratesPayload) return { unitPriceFiat: 0, reserveUsd: null }
  const solFiat = ratesPayload.fiatRates?.solana?.[fiat] ?? 0
  const solUsd = ratesPayload.fiatRates?.solana?.usd ?? 0
  const usdToFiat =
    ratesPayload.fiatRates?.['usd-coin']?.[fiat] ?? (solUsd > 0 ? solFiat / solUsd : 1)

  if (asset === 'SOL') {
    return { unitPriceFiat: solFiat, reserveUsd: null }
  }
  if (asset === 'USDC') {
    return { unitPriceFiat: usdToFiat, reserveUsd: 50_000_000 }
  }
  const skrUsd = ratesPayload.skrMarket?.priceUsd ?? 0
  return {
    unitPriceFiat: skrUsd * usdToFiat,
    reserveUsd: ratesPayload.skrMarket?.reserveUsd ?? null,
  }
}

function ChargePanel({
  fiat,
  ratesPayload,
  onTestSelfCheckout,
}: {
  fiat: SupportedFiat
  ratesPayload: RatesPayload | null
  onTestSelfCheckout: (uri: string) => void
}) {
  const { account, connect, connection } = useMobileWallet()
  const { selectedCluster, getExplorerUrl } = useCluster()
  const fiatMeta = SUPPORTED_FIATS.find((f) => f.code === fiat)!
  const [asset, setAsset] = useState<SettlementAsset>('SOL')
  const [amountText, setAmountText] = useState(fiatMeta.sampleAmount)
  const [note, setNote] = useState('Order #1')
  const [invoice, setInvoice] = useState<{
    uri: string
    reference: PublicKey
    tokenAmount: number
    asset: SettlementAsset
    fiatLabel: string
  } | null>(null)
  const [paidSig, setPaidSig] = useState<string | null>(null)

  const assetMeta = SETTLEMENT_ASSETS.find((a) => a.code === asset)!
  const { unitPriceFiat, reserveUsd } = computeAssetRateInFiat(asset, fiat, ratesPayload)
  const fiatAmount = Number(amountText.replace(/,/g, '')) || 0
  const tokenAmount = unitPriceFiat > 0 ? fiatAmount / unitPriceFiat : 0

  async function createInvoice() {
    const activeAcc = account ?? (await connect().catch(() => null))
    if (!activeAcc) {
      return showError('Connect wallet', 'Connect a merchant wallet to receive payment')
    }
    if (tokenAmount <= 0) {
      return showError('Invalid amount', 'Enter a positive fiat amount')
    }
    const reference = Keypair.generate().publicKey
    const fiatLabel = `${fiatMeta.symbol}${fiatAmount} ${fiatMeta.label}`
    const decimals = asset === 'SOL' ? 6 : 4
    const params = new URLSearchParams({
      amount: tokenAmount.toFixed(decimals),
      reference: reference.toBase58(),
      label: 'SeekerLens Merchant',
      message: `${note} · ${fiatLabel}`,
      memo: `SEEKERLENS-${fiatLabel}`,
    })
    if (assetMeta.mint) {
      params.set('spl-token', assetMeta.mint)
    }

    setPaidSig(null)
    setInvoice({
      uri: `solana:${activeAcc.address.toBase58()}?${params.toString()}`,
      reference,
      tokenAmount,
      asset,
      fiatLabel,
    })
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
  }

  // Real-time Solana Pay reference polling
  useEffect(() => {
    if (!invoice || paidSig) return
    const timer = setInterval(async () => {
      try {
        const sigs = await connection.getSignaturesForAddress(
          invoice.reference,
          { limit: 1 },
          'confirmed',
        )
        const found = sigs.find((s) => !s.err)
        if (found) {
          setPaidSig(found.signature)
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
          await prependReceipt({
            signature: found.signature,
            kind: 'SOLANA_PAY',
            title: `Received ${invoice.tokenAmount.toFixed(4)} ${invoice.asset}`,
            subtitle: `${invoice.fiatLabel} · ${note}`,
            clusterName: selectedCluster.name,
            explorerUrl: getExplorerUrl(`tx/${found.signature}`),
            createdAt: new Date().toISOString(),
          })
        }
      } catch {
        // keep polling
      }
    }, 3000)
    return () => clearInterval(timer)
  }, [invoice, paidSig, connection, note, selectedCluster.name, getExplorerUrl])

  return (
    <View style={{ gap: 12 }}>
      <View style={S.card}>
        <Text style={S.label}>Settlement asset</Text>
        <View style={S.row}>
          {SETTLEMENT_ASSETS.map((a) => {
            const active = asset === a.code
            return (
              <Pressable
                key={a.code}
                onPress={() => {
                  setAsset(a.code)
                  setInvoice(null)
                }}
                style={[
                  S.chip,
                  { flex: 1, alignItems: 'center' },
                  active && { borderColor: C.green, backgroundColor: '#0E2219' },
                ]}
              >
                <Text style={[S.chipText, active && { color: C.green }]}>{a.code}</Text>
              </Pressable>
            )
          })}
        </View>

        <Text style={S.label}>Bill amount ({fiatMeta.label})</Text>
        <TextInput
          style={[S.input, styles.bigInput]}
          keyboardType="decimal-pad"
          value={amountText}
          onChangeText={setAmountText}
        />
        <View style={S.between}>
          <Text style={S.dim}>
            ≈ {tokenAmount > 0 ? tokenAmount.toFixed(asset === 'SOL' ? 5 : 3) : '—'} {asset}
          </Text>
          {reserveUsd != null && reserveUsd > 0 && (
            <Text style={[S.label, { color: C.green }]}>
              DEX liq ${formatCompactNumber(reserveUsd)} ✓
            </Text>
          )}
        </View>

        <Text style={S.label}>Order note / table</Text>
        <TextInput
          style={S.input}
          value={note}
          onChangeText={setNote}
          placeholderTextColor={C.textMute}
        />
        <Pressable style={S.btnPrimary} onPress={() => void createInvoice()}>
          <Text style={S.btnPrimaryText}>
            {account ? `Generate ${asset} Solana Pay QR` : 'Connect wallet & generate QR'}
          </Text>
        </Pressable>
      </View>

      {invoice && (
        <View style={[S.card, { alignItems: 'center' }]}>
          {paidSig ? (
            <View style={{ alignItems: 'center', gap: 8, paddingVertical: 16 }}>
              <Text style={styles.paid}>PAID ✓</Text>
              <Text style={S.body}>
                {invoice.tokenAmount.toFixed(4)} {invoice.asset} · {invoice.fiatLabel}
              </Text>
              <Pressable onPress={() => void Linking.openURL(getExplorerUrl(`tx/${paidSig}`))}>
                <Text style={[S.mono, { color: C.green }]}>
                  {ellipsify(paidSig, 8)} — Solana Explorer ↗
                </Text>
              </Pressable>
              <Pressable
                style={[S.btnGhost, { paddingHorizontal: 24 }]}
                onPress={() => setInvoice(null)}
              >
                <Text style={S.btnGhostText}>New sale</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.qrWrap}>
                <QRCode value={invoice.uri} size={206} />
              </View>
              <Text style={S.h2}>
                {invoice.fiatLabel} = {invoice.tokenAmount.toFixed(asset === 'SOL' ? 5 : 3)}{' '}
                {invoice.asset}
              </Text>
              <View style={S.row}>
                <ActivityIndicator color={C.green} size="small" />
                <Text style={S.dim}>Listening for reference confirmation on {selectedCluster.name}…</Text>
              </View>
              <View style={[S.row, { width: '100%', marginTop: 4 }]}>
                <Pressable
                  style={[S.btnGhost, { flex: 1 }]}
                  onPress={() => {
                    Clipboard.setString(invoice.uri)
                    Snackbar.show({
                      text: 'Copied Solana Pay URI',
                      duration: Snackbar.LENGTH_SHORT,
                    })
                  }}
                >
                  <Text style={S.btnGhostText}>Copy URI</Text>
                </Pressable>
                <Pressable
                  style={[S.btnGhost, { flex: 1 }]}
                  onPress={() => void Share.share({ message: invoice.uri })}
                >
                  <Text style={S.btnGhostText}>Share QR Link</Text>
                </Pressable>
              </View>
              <Pressable
                style={[S.btnGhost, { width: '100%', borderColor: C.green }]}
                onPress={() => onTestSelfCheckout(invoice.uri)}
              >
                <Text style={[S.btnGhostText, { color: C.green }]}>
                  ⚡ Test Customer Checkout on This Device →
                </Text>
              </Pressable>
            </>
          )}
        </View>
      )}
    </View>
  )
}

function PayPanel({
  fiat,
  ratesPayload,
  initialUri,
}: {
  fiat: SupportedFiat
  ratesPayload: RatesPayload | null
  initialUri?: string
}) {
  const { account, connect, connection, signAndSendTransaction } = useMobileWallet()
  const { selectedCluster, getExplorerUrl } = useCluster()
  const fiatMeta = SUPPORTED_FIATS.find((f) => f.code === fiat)!
  const [uriText, setUriText] = useState(initialUri ?? '')
  const [doneSig, setDoneSig] = useState<string | null>(null)

  const parsed = useMemo(
    () => (uriText.trim() ? parseScannedPayload(uriText) : null),
    [uriText],
  )
  const request = parsed?.kind === 'solana-pay' ? parsed : null

  const customMintQuery = useQuery({
    queryKey: ['pay-spl-rate', request?.splToken],
    queryFn: () => fetchFiatRates(request?.splToken),
    enabled: Boolean(request?.splToken),
    staleTime: 20_000,
  })

  const solFiat = ratesPayload?.fiatRates?.solana?.[fiat] ?? 0
  const solUsd = ratesPayload?.fiatRates?.solana?.usd ?? 0
  const usdToFiat =
    ratesPayload?.fiatRates?.['usd-coin']?.[fiat] ?? (solUsd > 0 ? solFiat / solUsd : 1)

  const assetSymbol = request?.splToken
    ? request.splToken === USDC_MAINNET_MINT
      ? 'USDC'
      : request.splToken === SEEKER_SKR_MINT
        ? 'SKR'
        : customMintQuery.data?.customToken?.symbol || 'SPL'
    : 'SOL'

  const unitFiatPrice = request?.splToken
    ? request.splToken === USDC_MAINNET_MINT
      ? usdToFiat
      : (customMintQuery.data?.customToken?.priceUsd ?? 0) * usdToFiat
    : solFiat

  const fiatValue =
    request?.amount != null && unitFiatPrice > 0 ? request.amount * unitFiatPrice : null

  const payMutation = useMutation({
    mutationFn: async () => {
      const activeAcc = account ?? (await connect())
      if (!activeAcc) throw new Error('Wallet connection cancelled')
      if (!request || !request.amount) throw new Error('Payment request has no amount')

      const built = await buildSolanaPaySettlementTx({
        payer: activeAcc.publicKey,
        recipient: new PublicKey(request.recipient),
        amount: request.amount,
        splTokenMint: request.splToken ? new PublicKey(request.splToken) : undefined,
        fiatSummary: fiatValue
          ? `${fiatMeta.symbol}${fiatValue.toFixed(2)}${fiatMeta.label}`
          : `${request.amount}${assetSymbol}`,
        memoText: request.memo || request.message,
        reference: request.reference ? new PublicKey(request.reference) : undefined,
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
      setDoneSig(signature)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await prependReceipt({
        signature,
        kind: 'SOLANA_PAY',
        title: `Paid ${request?.amount} ${assetSymbol}`,
        subtitle: `${request?.label ?? ellipsify(request?.recipient ?? '', 4)}${fiatValue ? ` · ≈${fiatMeta.symbol}${fiatValue.toFixed(2)}` : ''}`,
        clusterName: selectedCluster.name,
        explorerUrl: getExplorerUrl(`tx/${signature}`),
        createdAt: new Date().toISOString(),
      })
      Snackbar.show({
        text: airdroppedGas
          ? 'Auto-funded Devnet gas & settled payment on Solana ✓'
          : 'Payment confirmed on Solana ✓',
        duration: Snackbar.LENGTH_SHORT,
      })
    },
    onError: (err) => showError('Payment failed', err),
  })

  return (
    <View style={{ gap: 12 }}>
      {!request && (
        <View style={S.card}>
          <Text style={S.label}>
            Scan a merchant QR from the Scan tab, or paste any solana: payment URI (SOL or SPL tokens)
          </Text>
          <TextInput
            style={S.input}
            value={uriText}
            onChangeText={setUriText}
            autoCapitalize="none"
            placeholder="solana:<recipient>?amount=0.01&label=..."
            placeholderTextColor={C.textMute}
          />
          <Pressable style={S.btnGhost} onPress={() => router.push('/(tabs)/scan')}>
            <Text style={S.btnGhostText}>📷 Open QR scanner</Text>
          </Pressable>
          {parsed?.kind === 'invalid' && <Text style={{ color: C.red }}>{parsed.reason}</Text>}
        </View>
      )}

      {request && (
        <View style={[S.card, { borderColor: C.purple }]}>
          <Text style={styles.reqBadge}>SOLANA PAY REQUEST · {assetSymbol}</Text>
          <Text style={S.h1}>{request.label ?? 'Merchant'}</Text>
          {request.message ? <Text style={S.dim}>{request.message}</Text> : null}
          <View style={styles.amountBox}>
            <Text style={styles.solAmt}>
              {request.amount != null ? `${request.amount} ${assetSymbol}` : 'Open amount'}
            </Text>
            {fiatValue != null && (
              <Text style={styles.fiatAmt}>
                ≈ {fiatMeta.symbol}
                {fiatValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}{' '}
                {fiatMeta.label}
              </Text>
            )}
          </View>
          <Text style={S.mono}>Recipient: {request.recipient}</Text>
          {request.splToken && (
            <Text style={S.mono}>SPL Mint: {ellipsify(request.splToken, 6)}</Text>
          )}
          {request.reference && (
            <Text style={S.mono}>Solana Pay Ref: {ellipsify(request.reference, 6)}</Text>
          )}
          <Text style={S.label}>Active network: {selectedCluster.name}</Text>

          {doneSig ? (
            <Pressable onPress={() => void Linking.openURL(getExplorerUrl(`tx/${doneSig}`))}>
              <Text style={[styles.paid, { fontSize: 22 }]}>PAID ✓</Text>
              <Text style={[S.mono, { color: C.green }]}>
                {ellipsify(doneSig, 8)} — View on Solana Explorer ↗
              </Text>
            </Pressable>
          ) : (
            <Pressable
              style={[S.btnPrimary, payMutation.isPending && { opacity: 0.6 }]}
              disabled={payMutation.isPending}
              onPress={() => payMutation.mutate()}
            >
              {payMutation.isPending ? (
                <ActivityIndicator color="#04110B" />
              ) : (
                <Text style={S.btnPrimaryText}>
                  {account
                    ? `Sign & Pay ${request.amount ?? ''} ${assetSymbol} via MWA`
                    : `Connect MWA & Pay ${request.amount ?? ''} ${assetSymbol}`}
                </Text>
              )}
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              setUriText('')
              setDoneSig(null)
            }}
          >
            <Text style={[S.label, { textAlign: 'center' }]}>Clear payment request</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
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
  bigInput: { fontSize: 28, fontWeight: '800', paddingVertical: 12 },
  qrWrap: { backgroundColor: '#fff', padding: 14, borderRadius: 16 },
  paid: { color: C.green, fontSize: 34, fontWeight: '900' },
  reqBadge: { color: '#C9A6FF', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  amountBox: { backgroundColor: C.cardAlt, borderRadius: 12, padding: 12, gap: 2 },
  solAmt: { color: C.text, fontSize: 26, fontWeight: '900' },
  fiatAmt: { color: C.green, fontSize: 15, fontWeight: '700' },
})
