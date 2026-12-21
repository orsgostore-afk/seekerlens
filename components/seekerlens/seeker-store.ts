import AsyncStorage from '@react-native-async-storage/async-storage'
import { SeekerVerificationReceipt } from '@/services/coingecko-service'

const KEY_WATCHLIST = 'seekerlens:watchlist:v1'
const KEY_RECEIPTS = 'seekerlens:receipts:v1'
const KEY_SEEKER_ID = 'seekerlens:seeker_id:v1'

export interface WatchlistAlertItem {
  mintAddress: string
  symbol: string
  name: string
  entryPriceUsd: number
  targetAboveUsd: number
  minLiquidityUsd: number
  addedAt: string
}

export interface OnChainReceiptItem {
  signature: string
  kind: 'SAFETY_AUDIT' | 'SOLANA_PAY' | 'JUPITER_SWAP'
  title: string
  subtitle: string
  clusterName: string
  explorerUrl: string
  createdAt: string
}

export async function loadWatchlist(): Promise<WatchlistAlertItem[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY_WATCHLIST)
    return raw ? (JSON.parse(raw) as WatchlistAlertItem[]) : []
  } catch {
    return []
  }
}

export async function saveWatchlistItem(item: WatchlistAlertItem): Promise<WatchlistAlertItem[]> {
  const existing = await loadWatchlist()
  const filtered = existing.filter((x) => x.mintAddress !== item.mintAddress)
  const updated = [item, ...filtered].slice(0, 25)
  await AsyncStorage.setItem(KEY_WATCHLIST, JSON.stringify(updated))
  return updated
}

export async function removeWatchlistItem(mintAddress: string): Promise<WatchlistAlertItem[]> {
  const existing = await loadWatchlist()
  const updated = existing.filter((x) => x.mintAddress !== mintAddress)
  await AsyncStorage.setItem(KEY_WATCHLIST, JSON.stringify(updated))
  return updated
}

export async function loadReceipts(): Promise<OnChainReceiptItem[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY_RECEIPTS)
    return raw ? (JSON.parse(raw) as OnChainReceiptItem[]) : []
  } catch {
    return []
  }
}

export async function prependReceipt(item: OnChainReceiptItem): Promise<OnChainReceiptItem[]> {
  const existing = await loadReceipts()
  const updated = [item, ...existing.filter((x) => x.signature !== item.signature)].slice(0, 30)
  await AsyncStorage.setItem(KEY_RECEIPTS, JSON.stringify(updated))
  return updated
}

export async function loadSeekerVerification(): Promise<SeekerVerificationReceipt | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY_SEEKER_ID)
    return raw ? (JSON.parse(raw) as SeekerVerificationReceipt) : null
  } catch {
    return null
  }
}

export async function saveSeekerVerification(
  receipt: SeekerVerificationReceipt | null,
): Promise<void> {
  if (!receipt) {
    await AsyncStorage.removeItem(KEY_SEEKER_ID)
    return
  }
  await AsyncStorage.setItem(KEY_SEEKER_ID, JSON.stringify(receipt))
}
