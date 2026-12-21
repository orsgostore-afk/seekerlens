import React, { useCallback, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { router, useFocusEffect } from 'expo-router'
import * as Haptics from 'expo-haptics'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { SeekerHeader } from '@/components/seekerlens/seeker-header'
import { CoinGeckoAttribution } from '@/components/seekerlens/coingecko-attribution'
import { C, S } from '@/components/seekerlens/theme'
import { QUICK_SCAN_PRESETS } from '@/constants/seeker-tokens'
import { parseScannedPayload } from '@/services/coingecko-service'
import { showError } from '@/utils/show-error'

export function routeScannedPayload(raw: string) {
  const parsed = parseScannedPayload(raw)
  if (parsed.kind === 'token') {
    router.push({ pathname: '/token/[mint]', params: { mint: parsed.mintAddress } })
    return true
  }
  if (parsed.kind === 'solana-pay') {
    router.push({ pathname: '/(tabs)/pay', params: { payUri: parsed.raw } })
    return true
  }
  showError('Scan not recognized', parsed.reason)
  return false
}

export default function ScanScreen() {
  const [permission, requestPermission] = useCameraPermissions()
  const [cameraActive, setCameraActive] = useState(true)
  const [manual, setManual] = useState('')
  const lockRef = useRef(false)

  // Pause the camera when the tab is not focused (saves battery, avoids double scans).
  useFocusEffect(
    useCallback(() => {
      lockRef.current = false
      setCameraActive(true)
      return () => setCameraActive(false)
    }, []),
  )

  const handleScan = useCallback(async (data: string) => {
    if (lockRef.current) return
    lockRef.current = true
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    const ok = routeScannedPayload(data)
    setTimeout(() => {
      lockRef.current = false
    }, ok ? 1500 : 2500)
  }, [])

  return (
    <SafeAreaView style={S.screen} edges={['top']}>
      <SeekerHeader />
      <ScrollView contentContainerStyle={S.scroll}>
        <View style={{ gap: 4 }}>
          <Text style={S.h1}>Scan before you buy</Text>
          <Text style={S.dim}>
            Point your camera at any Solana token QR, DEX link or Solana Pay request. SeekerLens X-Rays it with live
            CoinGecko on-chain data before your wallet ever signs.
          </Text>
        </View>

        <View style={styles.cameraFrame}>
          {permission?.granted ? (
            cameraActive ? (
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={({ data }) => void handleScan(data)}
              />
            ) : null
          ) : (
            <View style={styles.permissionBox}>
              <MaterialIcons name="photo-camera" size={40} color={C.green} />
              <Text style={[S.body, { textAlign: 'center' }]}>Camera access lets SeekerLens read token & Solana Pay QR codes.</Text>
              <Pressable style={[S.btnPrimary, { paddingHorizontal: 24 }]} onPress={() => void requestPermission()}>
                <Text style={S.btnPrimaryText}>Enable camera</Text>
              </Pressable>
            </View>
          )}
          {permission?.granted && (
            <View pointerEvents="none" style={styles.reticleWrap}>
              <View style={styles.reticle} />
              <Text style={styles.reticleHint}>Align QR inside the frame</Text>
            </View>
          )}
        </View>

        <View style={S.card}>
          <Text style={S.label}>Paste a mint address, DEX / Solscan link or solana: URI</Text>
          <View style={S.row}>
            <TextInput
              style={[S.input, { flex: 1 }]}
              placeholder="e.g. JUPyiwrYJFsk... or https://dexscreener.com/solana/..."
              placeholderTextColor={C.textMute}
              autoCapitalize="none"
              autoCorrect={false}
              value={manual}
              onChangeText={setManual}
              onSubmitEditing={() => manual.trim() && routeScannedPayload(manual)}
            />
            <Pressable
              style={[S.btnPrimary, { paddingHorizontal: 16 }]}
              onPress={() => manual.trim() && routeScannedPayload(manual)}
            >
              <MaterialIcons name="arrow-forward" size={20} color="#04110B" />
            </Pressable>
          </View>
        </View>

        <View style={{ gap: 8 }}>
          <Text style={S.label}>1-tap demo scans (no QR needed — perfect for emulator testing)</Text>
          <View style={styles.presetGrid}>
            {QUICK_SCAN_PRESETS.map((p) => (
              <Pressable
                key={p.label}
                onPress={() => {
                  void Haptics.selectionAsync()
                  routeScannedPayload(p.payload)
                }}
                style={({ pressed }) => [styles.preset, pressed && { opacity: 0.7 }]}
              >
                <Text style={[styles.presetBadge, p.kind === 'solana-pay' && { color: C.purple }]}>{p.badge}</Text>
                <Text style={styles.presetTitle}>{p.label}</Text>
                <Text style={styles.presetSub}>{p.subtitle}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <CoinGeckoAttribution />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  cameraFrame: {
    height: 280,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#05080D',
    borderWidth: 1,
    borderColor: C.border,
  },
  permissionBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 },
  reticleWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: 10 },
  reticle: {
    width: 190,
    height: 190,
    borderRadius: 22,
    borderWidth: 3,
    borderColor: C.green,
    backgroundColor: 'rgba(20,241,149,0.04)',
  },
  reticleHint: { color: '#DFFBEF', fontSize: 12, fontWeight: '700', textShadowColor: '#000', textShadowRadius: 4 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  preset: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: C.border,
    gap: 3,
  },
  presetBadge: { color: C.green, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  presetTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  presetSub: { color: C.textDim, fontSize: 11 },
})
