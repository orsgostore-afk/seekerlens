import React, { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import * as Haptics from 'expo-haptics'
import { useCluster } from '@/components/cluster/cluster-provider'
import { ClusterNetwork } from '@/components/cluster/cluster-network'
import { useQuery } from '@tanstack/react-query'
import { ellipsify } from '@/utils/ellipsify'
import { showError } from '@/utils/show-error'

export function SeekerHeader({ sgtVerified = false }: { sgtVerified?: boolean }) {
  const { account, connect, disconnect, connection } = useMobileWallet()
  const { selectedCluster, clusters, setSelectedCluster } = useCluster()
  const [busy, setBusy] = useState(false)

  const pubkey: PublicKey | null = account?.publicKey ?? null
  const balanceQuery = useQuery({
    queryKey: ['get-balance', { endpoint: connection.rpcEndpoint, address: pubkey?.toBase58() }],
    queryFn: () => connection.getBalance(pubkey as PublicKey),
    enabled: Boolean(pubkey),
    refetchInterval: 20_000,
  })
  const solBalance =
    pubkey && typeof balanceQuery.data === 'number'
      ? (balanceQuery.data / LAMPORTS_PER_SOL).toFixed(3)
      : null

  async function handleWalletPress() {
    if (busy) return
    setBusy(true)
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      if (account) {
        await disconnect()
      } else {
        await connect()
      }
    } catch (err) {
      showError('Mobile Wallet Adapter error', err)
    } finally {
      setBusy(false)
    }
  }

  function handleToggleCluster() {
    void Haptics.selectionAsync()
    const target =
      selectedCluster.network === ClusterNetwork.Devnet
        ? clusters.find((c) => c.network === ClusterNetwork.Mainnet) || clusters[0]
        : clusters.find((c) => c.network === ClusterNetwork.Devnet) || clusters[0]
    setSelectedCluster(target)
  }

  const isDevnet = selectedCluster.network === ClusterNetwork.Devnet

  return (
    <View style={styles.bar}>
      <View style={styles.brandGroup}>
        <View style={styles.logoMark}>
          <Text style={styles.logoGlyph}>◎</Text>
        </View>
        <View>
          <View style={styles.brandTitleRow}>
            <Text style={styles.brandName}>SeekerLens</Text>
            {sgtVerified && (
              <View style={styles.sgtPill}>
                <Text style={styles.sgtPillText}>SGT</Text>
              </View>
            )}
          </View>
          <Text style={styles.brandTagline}>Scan · Verify · Pay</Text>
        </View>
      </View>

      <View style={styles.rightGroup}>
        <Pressable
          onPress={handleToggleCluster}
          style={[styles.clusterChip, isDevnet ? styles.clusterDevnet : styles.clusterMainnet]}
        >
          <View
            style={[
              styles.clusterDot,
              { backgroundColor: isDevnet ? '#F5A623' : '#14F195' },
            ]}
          />
          <Text style={styles.clusterText}>{isDevnet ? 'Devnet' : 'Mainnet'}</Text>
        </Pressable>

        <Pressable
          onPress={() => void handleWalletPress()}
          disabled={busy}
          style={[styles.walletBtn, account ? styles.walletConnected : styles.walletConnectCta]}
        >
          {busy ? (
            <ActivityIndicator size="small" color="#080C12" />
          ) : account ? (
            <View style={styles.walletInfoCol}>
              <Text style={styles.walletAddr}>
                {ellipsify(account.address.toString(), 4)}
              </Text>
              {solBalance != null && <Text style={styles.walletBal}>{solBalance} SOL</Text>}
            </View>
          ) : (
            <Text style={styles.connectText}>Connect MWA</Text>
          )}
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#0A0F18',
    borderBottomWidth: 1,
    borderBottomColor: '#1A2434',
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoMark: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(20, 241, 149, 0.16)',
    borderWidth: 1,
    borderColor: '#14F195',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoGlyph: {
    color: '#14F195',
    fontSize: 18,
    fontWeight: '800',
  },
  brandTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  brandName: {
    color: '#F5F8FC',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  sgtPill: {
    backgroundColor: 'rgba(153, 69, 255, 0.25)',
    borderWidth: 1,
    borderColor: '#9945FF',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  sgtPillText: {
    color: '#D5B3FF',
    fontSize: 9,
    fontWeight: '800',
  },
  brandTagline: {
    color: '#7D90A9',
    fontSize: 11,
    fontWeight: '500',
  },
  rightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clusterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  clusterDevnet: {
    backgroundColor: 'rgba(245, 166, 35, 0.12)',
    borderColor: 'rgba(245, 166, 35, 0.4)',
  },
  clusterMainnet: {
    backgroundColor: 'rgba(20, 241, 149, 0.12)',
    borderColor: 'rgba(20, 241, 149, 0.4)',
  },
  clusterDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  clusterText: {
    color: '#E3ECF7',
    fontSize: 11,
    fontWeight: '700',
  },
  walletBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 11,
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletConnectCta: {
    backgroundColor: '#14F195',
  },
  walletConnected: {
    backgroundColor: '#141E2E',
    borderWidth: 1,
    borderColor: '#293B56',
  },
  connectText: {
    color: '#061019',
    fontSize: 12,
    fontWeight: '800',
  },
  walletInfoCol: {
    alignItems: 'flex-end',
  },
  walletAddr: {
    color: '#F5F8FC',
    fontSize: 11,
    fontWeight: '700',
  },
  walletBal: {
    color: '#14F195',
    fontSize: 10,
    fontWeight: '700',
  },
})
