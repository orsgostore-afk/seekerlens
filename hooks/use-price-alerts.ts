import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import {
  AndroidImportance,
  SchedulableTriggerInputTypes,
  addNotificationResponseReceivedListener,
  getPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications'
import * as Haptics from 'expo-haptics'
import { fetchTokenXRay, formatCompactNumber, formatUsdPrice } from '@/services/coingecko-service'
import { loadWatchlist, saveWatchlistItem } from '@/components/seekerlens/seeker-store'

const POLL_MS = 60_000
const ALERT_CHANNEL_ID = 'seekerlens-price-alerts'

setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

export async function ensureNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await setNotificationChannelAsync(ALERT_CHANNEL_ID, {
      name: 'Price & liquidity alerts',
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 180, 90, 180],
      lightColor: '#14F195',
    })
  }
  const current = await getPermissionsAsync()
  if (current.granted) return true
  const req = await requestPermissionsAsync()
  return req.granted
}

export async function sendLocalAlert(title: string, body: string, data: Record<string, string>) {
  await scheduleNotificationAsync({
    content: { title, body, data, sound: true },
    trigger:
      Platform.OS === 'android'
        ? {
            channelId: ALERT_CHANNEL_ID,
            seconds: 1,
            type: SchedulableTriggerInputTypes.TIME_INTERVAL,
          }
        : null,
  })
}

/**
 * Checks every watched token against live CoinGecko on-chain data and fires a native
 * Android notification when the price target is crossed or liquidity drains below the floor.
 * Runs while SeekerLens is open or resumed (each alert fires once, then re-arms on reset).
 */
export function usePriceAlertWatcher(onOpenToken: (mint: string) => void) {
  const busy = useRef(false)

  useEffect(() => {
    let cancelled = false

    async function checkOnce() {
      if (busy.current) return
      busy.current = true
      try {
        const list = await loadWatchlist()
        for (const item of list) {
          if (cancelled) return
          try {
            const res = await fetchTokenXRay(item.mintAddress, 'hour')
            const t = res.token
            const priceHit = item.targetAboveUsd > 0 && t.priceUsd >= item.targetAboveUsd
            const liqDrain = item.minLiquidityUsd > 0 && t.reserveUsd > 0 && t.reserveUsd < item.minLiquidityUsd
            if (priceHit) {
              await sendLocalAlert(
                `🎯 ${t.symbol} hit ${formatUsdPrice(item.targetAboveUsd)}`,
                `Now ${formatUsdPrice(t.priceUsd)} · liquidity $${formatCompactNumber(t.reserveUsd)}. Tap to re-scan before you swap.`,
                { mint: item.mintAddress },
              )
              await saveWatchlistItem({ ...item, targetAboveUsd: 0 })
            }
            if (liqDrain) {
              await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
              await sendLocalAlert(
                `⚠️ ${t.symbol} liquidity draining`,
                `Pool reserve fell to $${formatCompactNumber(t.reserveUsd)} (floor $${formatCompactNumber(item.minLiquidityUsd)}). Possible rug — check now.`,
                { mint: item.mintAddress },
              )
              await saveWatchlistItem({ ...item, minLiquidityUsd: 0 })
            }
          } catch {
            // skip individual token failures (rate limit / not indexed)
          }
        }
      } finally {
        busy.current = false
      }
    }

    void checkOnce()
    const timer = setInterval(() => void checkOnce(), POLL_MS)
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkOnce()
    })
    const tapSub = addNotificationResponseReceivedListener((resp) => {
      const mint = resp.notification.request.content.data?.mint
      if (typeof mint === 'string') onOpenToken(mint)
    })

    return () => {
      cancelled = true
      clearInterval(timer)
      appSub.remove()
      tapSub.remove()
    }
  }, [onOpenToken])
}
