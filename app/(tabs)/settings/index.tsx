import React, { useCallback, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { LAMPORTS_PER_SOL } from '@solana/web3.js'
import { fromUint8Array } from 'js-base64'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { showToast } from '@/utils/notify'
import { SeekerHeader } from '@/components/seekerlens/seeker-header'
import { CoinGeckoAttribution } from '@/components/seekerlens/coingecko-attribution'
import { C, S } from '@/components/seekerlens/theme'
import { useCluster } from '@/components/cluster/cluster-provider'
import { ClusterNetwork } from '@/components/cluster/cluster-network'
import {
  OnChainReceiptItem,
  loadReceipts,
  loadSeekerVerification,
  saveSeekerVerification,
} from '@/components/seekerlens/seeker-store'
import {
  SeekerVerificationReceipt,
  checkProxyHealth,
  fetchWalletXRay,
  formatCompactNumber,
  formatUsdPrice,
  getConfiguredProxyUrl,
  setConfiguredProxyUrl,
  verifySeekerIdentity,
} from '@/services/coingecko-service'
import { ellipsify } from '@/utils/ellipsify'
import { showError } from '@/utils/show-error'

// Active Solana ecosystem treasury address for 1-tap Mainnet Wallet X-Ray demo when on Devnet Fake Wallet
const SAMPLE_ECOSYSTEM_WALLET = 'GitYucwpNcg6Dx1Y15UQ9TQn8LZMX1uuqQNn8rXxEWNC'

export default function SeekerIdScreen() {
  const { inspectWallet } = useLocalSearchParams<{ inspectWallet?: string }>()
  const { account, connect, disconnect, signMessages, connection } = useMobileWallet()
  const { selectedCluster } = useCluster()
  const queryClient = useQueryClient()

  const [verification, setVerification] = useState<SeekerVerificationReceipt | null>(null)
  const [receipts, setReceipts] = useState<OnChainReceiptItem[]>([])
  const [walletOverride, setWalletOverride] = useState<string | null>(null)
  const [proxyInput, setProxyInput] = useState<string>('')

  const walletTarget =
    walletOverride !== null
      ? walletOverride
      : inspectWallet || account?.address?.toBase58() || ''

  const isDevnet = selectedCluster.network === ClusterNetwork.Devnet

  useFocusEffect(
    useCallback(() => {
      void loadReceipts().then(setReceipts)
      void loadSeekerVerification().then(setVerification)
      void getConfiguredProxyUrl().then(setProxyInput)
    }, []),
  )

  const proxyHealth = useQuery({
    queryKey: ['proxy-health', proxyInput],
    queryFn: () => checkProxyHealth(),
    staleTime: 25_000,
    retry: 1,
  })

  const walletXRay = useQuery({
    queryKey: ['wallet-xray', walletTarget],
    queryFn: () => fetchWalletXRay(walletTarget.trim()),
    enabled: walletTarget.trim().length >= 32,
    staleTime: 30_000,
    retry: 1,
  })

  const verifyMutation = useMutation({
    mutationFn: async () => {
      const activeAcc = account ?? (await connect())
      if (!activeAcc) throw new Error('Wallet connection cancelled')

      const pubkeyStr = activeAcc.publicKey.toBase58()
      const challenge = [
        'SeekerLens Hardware & SGT Verification',
        `Wallet: ${pubkeyStr}`,
        `Cluster: ${selectedCluster.id}`,
        `Timestamp: ${new Date().toISOString()}`,
      ].join('\n')

      const msgBytes = new TextEncoder().encode(challenge)
      const signed = await signMessages(msgBytes)
      const sigBytes = Array.isArray(signed) ? signed[0] : signed
      const signatureBase64 = fromUint8Array(sigBytes)

      return verifySeekerIdentity({
        publicKey: pubkeyStr,
        message: challenge,
        signature: signatureBase64,
      })
    },
    onSuccess: async (receipt) => {
      setVerification(receipt)
      await saveSeekerVerification(receipt)
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      showToast(
        receipt.isSeekerGenesisHolder
          ? 'Verified Seeker Genesis Token (SGT) holder ✓'
          : 'Ed25519 wallet ownership verified cryptographically ✓',
        true,
      )
    },
    onError: (err) => showError('Seeker verification failed', err),
  })

  const airdropMutation = useMutation({
    mutationFn: async () => {
      const activeAcc = account ?? (await connect())
      if (!activeAcc) throw new Error('Connect a wallet first')
      const sig = await connection.requestAirdrop(
        activeAcc.publicKey,
        Math.round(0.5 * LAMPORTS_PER_SOL),
      )
      const latest = await connection.getLatestBlockhash()
      await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed')
      return sig
    },
    onSuccess: async () => {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await queryClient.invalidateQueries({ queryKey: ['get-balance'] })
      showToast('Airdropped 0.5 Devnet SOL ✓')
    },
    onError: (err) => showError('Devnet airdrop rate-limited', err),
  })

  async function handleSaveProxy() {
    await setConfiguredProxyUrl(proxyInput)
    await queryClient.invalidateQueries()
    void proxyHealth.refetch()
    showToast('Updated CoinGecko edge proxy URL')
  }

  const wReport = walletXRay.data?.wallet

  return (
    <SafeAreaView style={S.screen} edges={['top']}>
      <SeekerHeader sgtVerified={Boolean(verification?.isSeekerGenesisHolder)} />
      <ScrollView contentContainerStyle={S.scroll} keyboardShouldPersistTaps="handled">
        <Text style={S.h1}>Seeker ID & Vault</Text>
        <Text style={S.dim}>
          Two-pronged cryptographic Seeker Genesis Token (SGT) + $SKR verification, live multi-token wallet hygiene
          X-Ray, and your immutable on-chain receipt ledger.
        </Text>

        {/* 1. Seeker Hardware & SGT Cryptographic Verification */}
        <View style={[S.card, styles.sgtCard]}>
          <View style={S.between}>
            <Text style={styles.sgtEyebrow}>SOLANA MOBILE STACK · SIWS + TOKEN-2022</Text>
            {verification?.signatureVerified && (
              <Text style={{ color: C.green, fontSize: 11, fontWeight: '800' }}>
                {verification.tier.replace(/_/g, ' ')}
              </Text>
            )}
          </View>
          <Text style={S.h2}>Seeker Genesis Token (SGT) Attestation</Text>
          <Text style={S.dim}>
            Signs an Ed25519 challenge via Mobile Wallet Adapter and verifies server-side against Token-2022 SGT
            authority GT2z..p3A4 and $SKR mint SKRb..ZhW3.
          </Text>

          {verification && (
            <View style={styles.verifyBox}>
              <Text style={S.body}>
                Wallet: <Text style={S.mono}>{ellipsify(verification.publicKey, 6)}</Text>
              </Text>
              <Text style={S.dim}>
                Ed25519 Signature: <Text style={{ color: C.green, fontWeight: '700' }}>Verified ✓</Text> · SGT NFTs:{' '}
                {verification.sgtMints.length} · $SKR Balance: {verification.skrBalance.toLocaleString()}
              </Text>
            </View>
          )}

          <Pressable
            style={[S.btnPrimary, verifyMutation.isPending && { opacity: 0.6 }]}
            disabled={verifyMutation.isPending}
            onPress={() => verifyMutation.mutate()}
          >
            {verifyMutation.isPending ? (
              <ActivityIndicator color="#04110B" />
            ) : (
              <Text style={S.btnPrimaryText}>
                {account
                  ? 'Verify Seeker Identity (Sign Message via MWA)'
                  : 'Connect MWA & Verify Seeker Identity'}
              </Text>
            )}
          </Pressable>

          <View style={S.row}>
            {isDevnet && (
              <Pressable
                style={[S.btnGhost, { flex: 1 }]}
                disabled={airdropMutation.isPending}
                onPress={() => airdropMutation.mutate()}
              >
                <Text style={S.btnGhostText}>
                  {airdropMutation.isPending ? 'Requesting…' : '💧 +0.5 Devnet SOL'}
                </Text>
              </Pressable>
            )}
            {account && (
              <Pressable
                style={[S.btnGhost, { flex: 1 }]}
                onPress={() => {
                  void disconnect()
                  setVerification(null)
                  void saveSeekerVerification(null)
                }}
              >
                <Text style={[S.btnGhostText, { color: C.red }]}>Disconnect Wallet</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* 2. Wallet Portfolio & Rug Hygiene X-Ray */}
        <View style={S.card}>
          <View style={S.between}>
            <Text style={S.h2}>Wallet Portfolio & Hygiene X-Ray</Text>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync()
                setWalletOverride(SAMPLE_ECOSYSTEM_WALLET)
              }}
            >
              <Text style={{ color: C.green, fontSize: 12, fontWeight: '700' }}>
                Load Mainnet Sample
              </Text>
            </Pressable>
          </View>
          <Text style={S.dim}>
            Batch-prices up to 25 SPL & Token-2022 holdings in a single CoinGecko Onchain multi-token query and flags
            illiquid rug-exposure tokens.
          </Text>

          <View style={S.row}>
            <TextInput
              style={[S.input, { flex: 1 }]}
              value={walletTarget}
              onChangeText={setWalletOverride}
              placeholder="Paste any Solana wallet address…"
              placeholderTextColor={C.textMute}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {account && (
              <Pressable
                style={S.chip}
                onPress={() => setWalletOverride(account.address.toBase58())}
              >
                <Text style={S.chipText}>My Wallet</Text>
              </Pressable>
            )}
          </View>

          {walletXRay.isLoading ? (
            <ActivityIndicator color={C.green} style={{ marginVertical: 12 }} />
          ) : wReport ? (
            <View style={{ gap: 10 }}>
              <View style={styles.portfolioHero}>
                <View>
                  <Text style={S.label}>Total Mainnet Value</Text>
                  <Text style={styles.totalVal}>
                    ${wReport.totalUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </Text>
                  <Text style={S.label}>
                    {wReport.solBalance.toFixed(3)} SOL (${wReport.solValueUsd.toFixed(2)}) +{' '}
                    {wReport.holdingsCount} SPL tokens
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={S.label}>Hygiene</Text>
                  <Text
                    style={[
                      styles.hygieneScore,
                      {
                        color:
                          wReport.hygieneScore >= 75
                            ? C.green
                            : wReport.hygieneScore >= 50
                              ? C.amber
                              : C.red,
                      },
                    ]}
                  >
                    {wReport.hygieneScore}/100
                  </Text>
                  <Text style={S.label}>{wReport.riskyHoldingsCount} thin/unindexed</Text>
                </View>
              </View>

              {wReport.holdings.slice(0, 6).map((h) => (
                <Pressable
                  key={h.mint}
                  style={styles.holdingRow}
                  onPress={() =>
                    router.push({ pathname: '/token/[mint]', params: { mint: h.mint } })
                  }
                >
                  {h.imageUrl ? (
                    <Image source={{ uri: h.imageUrl }} style={styles.tokenIcon} />
                  ) : (
                    <View style={[styles.tokenIcon, { backgroundColor: C.cardAlt }]} />
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {h.symbol}{' '}
                      <Text style={S.label}>({formatCompactNumber(h.uiAmount)})</Text>
                    </Text>
                    <Text
                      style={[
                        S.label,
                        (h.liquidityFlag === 'THIN_LIQUIDITY' ||
                          h.liquidityFlag === 'UNINDEXED') && { color: C.amber },
                      ]}
                    >
                      {h.liquidityFlag.replace('_', ' ')} · liq $
                      {formatCompactNumber(h.reserveUsd)}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.rowTitle}>{formatUsdPrice(h.valueUsd)}</Text>
                    <Text style={S.label}>X-Ray →</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : walletXRay.isError ? (
            <Text style={{ color: C.red, fontSize: 12 }}>
              {String((walletXRay.error as Error)?.message ?? 'Could not inspect wallet')}
            </Text>
          ) : null}
        </View>

        {/* 3. Verified On-Chain Receipt Ledger */}
        <View style={S.card}>
          <Text style={S.h2}>On-Chain Receipt Ledger ({receipts.length})</Text>
          {receipts.length === 0 ? (
            <Text style={S.dim}>
              No anchored safety audits, swaps, or Solana Pay settlements yet. Scan a token or run a POS checkout to
              record your first on-chain receipt.
            </Text>
          ) : (
            receipts.slice(0, 10).map((r) => (
              <Pressable
                key={r.signature}
                style={styles.receiptRow}
                onPress={() => void Linking.openURL(r.explorerUrl)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{r.title}</Text>
                  <Text style={S.label}>
                    {r.clusterName} · {r.subtitle}
                  </Text>
                </View>
                <Text style={[S.mono, { color: C.green }]}>
                  {ellipsify(r.signature, 4)} ↗
                </Text>
              </Pressable>
            ))
          )}
        </View>

        {/* 4. Zero-Key Edge Proxy Health & Configuration */}
        <View style={S.card}>
          <View style={S.between}>
            <Text style={S.h2}>Zero-Key Data Engine</Text>
            <Text
              style={{
                color: proxyHealth.data?.ok ? C.green : C.amber,
                fontSize: 12,
                fontWeight: '700',
              }}
            >
              {proxyHealth.data?.ok
                ? proxyHealth.data.mode === 'DIRECT_ZERO_KEY'
                  ? 'Direct Zero-Key Live ✓'
                  : `Edge Proxy Online (${proxyHealth.data.cacheEntries}) ✓`
                : 'Checking…'}
            </Text>
          </View>
          <Text style={S.dim}>
            Works standalone out-of-the-box with zero embedded API keys, or attach your own Cloudflare Worker edge proxy
            below for dedicated CoinGecko quota.
          </Text>
          <TextInput
            style={S.input}
            value={proxyInput}
            onChangeText={setProxyInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://your-worker.workers.dev"
            placeholderTextColor={C.textMute}
          />
          <Pressable style={S.btnGhost} onPress={() => void handleSaveProxy()}>
            <Text style={S.btnGhostText}>Save & Test Proxy Endpoint</Text>
          </Pressable>
        </View>

        <CoinGeckoAttribution />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  sgtCard: { borderColor: C.purple, backgroundColor: '#110D1F' },
  sgtEyebrow: { color: '#C9A6FF', fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  verifyBox: {
    backgroundColor: 'rgba(20, 241, 149, 0.08)',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(20, 241, 149, 0.3)',
    gap: 4,
  },
  portfolioHero: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.cardAlt,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: C.border,
  },
  totalVal: { color: C.text, fontSize: 22, fontWeight: '900' },
  hygieneScore: { fontSize: 20, fontWeight: '900' },
  holdingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  tokenIcon: { width: 32, height: 32, borderRadius: 16 },
  rowTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
})
