import AsyncStorage from '@react-native-async-storage/async-storage'
import { SupportedFiat } from '@/constants/seeker-tokens'
import {
  directFetchFiatRates,
  directFetchRadar,
  directFetchTokenXRay,
  directFetchWalletXRay,
  directVerifySeekerIdentity,
} from '@/services/direct-live-engine'

const STORAGE_PROXY_KEY = 'seekerlens:proxy_url'

// Optional edge proxy URL. When empty (default standalone APK / web demo), SeekerLens runs its
// built-in zero-key direct live engine against public endpoints with automatic burst pacing & SWR cache.
export const DEFAULT_PROXY_URL = process.env.EXPO_PUBLIC_PROXY_URL || ''

let runtimeProxyOverride: string | null = null

export async function getConfiguredProxyUrl(): Promise<string> {
  if (runtimeProxyOverride) return runtimeProxyOverride
  try {
    const saved = await AsyncStorage.getItem(STORAGE_PROXY_KEY)
    if (saved && saved.trim().startsWith('http')) {
      runtimeProxyOverride = saved.trim().replace(/\/+$/, '')
      return runtimeProxyOverride
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PROXY_URL.replace(/\/+$/, '')
}

export async function setConfiguredProxyUrl(url: string): Promise<void> {
  const clean = url.trim().replace(/\/+$/, '')
  runtimeProxyOverride = clean || null
  if (clean) {
    await AsyncStorage.setItem(STORAGE_PROXY_KEY, clean)
  } else {
    await AsyncStorage.removeItem(STORAGE_PROXY_KEY)
  }
}

export interface OhlcvCandle {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface DexPoolSummary {
  address: string
  name: string
  reserveUsd: number
  volume24hUsd: number
  priceChange24h: number
  poolCreatedAt: string | null
  buys24h: number
  sells24h: number
}

export interface RecentPoolTrade {
  txHash: string
  kind: 'buy' | 'sell'
  volumeUsd: number
  tokenAmount: number
  priceUsd: number
  maker: string
  timestamp: string | null
}

export interface TradeForensics {
  sampledTrades: number
  uniqueTraders: number
  uniqueTraderRatio: number
  washRiskSuspected: boolean
  buyCount: number
  sellCount: number
  buyVolumeUsd: number
  sellVolumeUsd: number
  netFlowUsd: number
  sellPressurePct: number
  whaleSellsCount: number
  largestTradeUsd: number
  recentTrades: RecentPoolTrade[]
}

export interface TokenXRayData {
  address: string
  name: string
  symbol: string
  decimals: number | null
  imageUrl: string | null
  coingeckoCoinId: string | null
  priceUsd: number
  reserveUsd: number
  volume24hUsd: number
  fdvUsd: number
  marketCapUsd: number
  gtScore: number | null
  gtScoreDetails: Record<string, number> | null
  holdersCount: number | null
  holdersDistribution: Record<string, string | number> | null
  mintAuthorityFlag: string | null
  freezeAuthorityFlag: string | null
  isHoneypotFlag: string | null
  description: string | null
  websites: string[]
  topPools: DexPoolSummary[]
  primaryPoolAddress: string | null
  ohlcv: OhlcvCandle[]
  tradeForensics: TradeForensics | null
  timeframe: 'minute' | 'hour' | 'day'
}

export interface RadarPoolItem {
  poolAddress: string
  name: string
  baseTokenAddress: string
  baseTokenName: string
  baseTokenSymbol: string
  baseTokenImage: string | null
  dexName: string
  priceUsd: number
  priceChange24h: number
  priceChange1h: number
  volume24hUsd: number
  reserveUsd: number
  fdvUsd: number
  poolCreatedAt: string | null
  txns24hBuys: number
  txns24hSells: number
}

export interface RadarPayload {
  ok: boolean
  updatedAt: string
  benchmarks: Record<string, Record<string, number>>
  skrToken: {
    address: string
    name: string
    symbol: string
    imageUrl: string | null
    priceUsd: number
    reserveUsd: number
    volume24hUsd: number
    fdvUsd: number
  } | null
  trendingPools: RadarPoolItem[]
  newPools: RadarPoolItem[]
}

export type SupportedFiatMap = Record<SupportedFiat | 'usd_24h_change', number>

export interface RatesPayload {
  ok: boolean
  updatedAt: string
  fiatRates: Record<string, SupportedFiatMap>
  skrMarket?: {
    mint: string
    priceUsd: number
    reserveUsd: number
  }
  customToken: {
    address: string
    name: string
    symbol: string
    decimals?: number
    priceUsd: number
    reserveUsd: number
    volume24hUsd: number
  } | null
}

export interface WalletHoldingItem {
  mint: string
  symbol: string
  name: string
  imageUrl: string | null
  program: string
  decimals: number
  uiAmount: number
  priceUsd: number
  valueUsd: number
  reserveUsd: number
  liquidityFlag: 'DEEP' | 'MODERATE' | 'THIN_LIQUIDITY' | 'UNINDEXED'
}

export interface WalletXRayReport {
  publicKey: string
  solBalance: number
  solUsdPrice: number
  solValueUsd: number
  splTotalUsd: number
  totalUsd: number
  holdingsCount: number
  riskyHoldingsCount: number
  hygieneScore: number
  holdings: WalletHoldingItem[]
}

export interface SeekerVerificationReceipt {
  ok: boolean
  signatureVerified: boolean
  publicKey: string
  isSeekerGenesisHolder: boolean
  sgtAuthorityChecked: string
  sgtMints: string[]
  token2022Count: number
  skrMintChecked: string
  skrBalance: number
  tier: 'SEEKER_GENESIS_VERIFIED' | 'SKR_HOLDER_VERIFIED' | 'SOLANA_WALLET_VERIFIED'
  verifiedAt: string
}

export interface ProxyHealthStatus {
  ok: boolean
  service: string
  mode?: 'EDGE_PROXY' | 'DIRECT_ZERO_KEY'
  version?: string
  keyConfigured: boolean
  cacheEntries: number
  capabilities?: string[]
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 11000): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers || {}),
      },
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      throw new Error(body?.error || `HTTP ${res.status}`)
    }
    return body as T
  } finally {
    clearTimeout(timer)
  }
}

export async function checkProxyHealth(overrideUrl?: string): Promise<ProxyHealthStatus> {
  const proxy = (overrideUrl ?? (await getConfiguredProxyUrl())).trim().replace(/\/+$/, '')
  if (!proxy) {
    return {
      ok: true,
      service: 'seekerlens-direct-live-engine',
      mode: 'DIRECT_ZERO_KEY',
      keyConfigured: false,
      cacheEntries: 0,
    }
  }
  const status = await fetchJsonWithTimeout<ProxyHealthStatus>(`${proxy}/health`, undefined, 5000)
  return { ...status, mode: 'EDGE_PROXY' }
}

export async function fetchRadarData(): Promise<RadarPayload> {
  const proxy = await getConfiguredProxyUrl()
  if (proxy) {
    try {
      return await fetchJsonWithTimeout<RadarPayload>(`${proxy}/api/coingecko/radar`, undefined, 7000)
    } catch {
      // Fall through to resilient built-in direct live engine
    }
  }
  return directFetchRadar()
}

export async function fetchTokenXRay(
  mintAddress: string,
  timeframe: 'minute' | 'hour' | 'day' = 'hour',
): Promise<{ ok: boolean; updatedAt: string; token: TokenXRayData }> {
  const proxy = await getConfiguredProxyUrl()
  if (proxy) {
    try {
      return await fetchJsonWithTimeout<{ ok: boolean; updatedAt: string; token: TokenXRayData }>(
        `${proxy}/api/coingecko/token/${encodeURIComponent(mintAddress)}?timeframe=${timeframe}`,
        undefined,
        8000,
      )
    } catch {
      // Fall through to resilient built-in direct live engine
    }
  }
  return directFetchTokenXRay(mintAddress, timeframe)
}

export async function fetchFiatRates(customMint?: string): Promise<RatesPayload> {
  const proxy = await getConfiguredProxyUrl()
  if (proxy) {
    try {
      const qs = customMint ? `?mint=${encodeURIComponent(customMint)}` : ''
      return await fetchJsonWithTimeout<RatesPayload>(`${proxy}/api/coingecko/rates${qs}`, undefined, 6000)
    } catch {
      // Fall through to resilient built-in direct live engine
    }
  }
  return directFetchFiatRates(customMint)
}

export async function fetchWalletXRay(
  publicKey: string,
): Promise<{ ok: boolean; updatedAt: string; wallet: WalletXRayReport }> {
  const proxy = await getConfiguredProxyUrl()
  if (proxy) {
    try {
      return await fetchJsonWithTimeout<{ ok: boolean; updatedAt: string; wallet: WalletXRayReport }>(
        `${proxy}/api/wallet/xray`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ publicKey }),
        },
        8000,
      )
    } catch {
      // Fall through to resilient built-in direct live engine
    }
  }
  return directFetchWalletXRay(publicKey)
}

export async function verifySeekerIdentity(payload: {
  publicKey: string
  message: string
  signature: string
}): Promise<SeekerVerificationReceipt> {
  const proxy = await getConfiguredProxyUrl()
  if (proxy) {
    try {
      return await fetchJsonWithTimeout<SeekerVerificationReceipt>(
        `${proxy}/api/seeker/verify`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        7000,
      )
    } catch {
      // Fall through to direct on-chain SGT check
    }
  }
  return directVerifySeekerIdentity(payload)
}

export type ParsedQrScan =
  | {
      kind: 'solana-pay'
      recipient: string
      amount?: number
      splToken?: string
      reference?: string
      label?: string
      message?: string
      memo?: string
      raw: string
    }
  | {
      kind: 'token'
      mintAddress: string
      raw: string
    }
  | {
      kind: 'invalid'
      reason: string
      raw: string
    }

const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const BASE58_EXTRACT_RE = /[1-9A-HJ-NP-Za-km-z]{32,44}/g

export function parseScannedPayload(rawInput: string): ParsedQrScan {
  const trimmed = (rawInput || '').trim()
  if (!trimmed) {
    return { kind: 'invalid', reason: 'Empty QR or input', raw: rawInput }
  }

  if (trimmed.toLowerCase().startsWith('solana:')) {
    const withoutScheme = trimmed.slice(7)
    const [recipientPart, queryPart] = withoutScheme.split('?')
    const recipient = (recipientPart || '').trim()
    if (!BASE58_MINT_RE.test(recipient)) {
      return { kind: 'invalid', reason: 'Invalid recipient address in Solana Pay QR', raw: trimmed }
    }
    const params = new URLSearchParams(queryPart || '')
    const amtStr = params.get('amount')
    const amount = amtStr && !Number.isNaN(Number(amtStr)) ? Number(amtStr) : undefined
    const splToken = params.get('spl-token') || undefined
    const reference = params.get('reference') || undefined
    return {
      kind: 'solana-pay',
      recipient,
      amount,
      splToken: splToken && BASE58_MINT_RE.test(splToken) ? splToken : undefined,
      reference: reference && BASE58_MINT_RE.test(reference) ? reference : undefined,
      label: params.get('label') || undefined,
      message: params.get('message') || undefined,
      memo: params.get('memo') || undefined,
      raw: trimmed,
    }
  }

  if (BASE58_MINT_RE.test(trimmed)) {
    return { kind: 'token', mintAddress: trimmed, raw: trimmed }
  }

  const matches = trimmed.match(BASE58_EXTRACT_RE)
  if (matches && matches.length > 0) {
    return { kind: 'token', mintAddress: matches[matches.length - 1], raw: trimmed }
  }

  return {
    kind: 'invalid',
    reason: 'Unrecognized QR format. Scan a Solana token mint, DEX URL, wallet QR, or Solana Pay QR.',
    raw: trimmed,
  }
}

export interface OnChainMintAudit {
  exists: boolean
  isWalletAccount?: boolean
  program: 'spl-token' | 'token-2022' | 'system-wallet' | 'other'
  decimals: number | null
  mintAuthority: string | null
  freezeAuthority: string | null
  uiSupply: number | null
}

export interface SafetySignal {
  label: string
  detail: string
  level: 'good' | 'warn' | 'danger'
}

export interface SafetyVerdict {
  score: number
  grade: 'SAFE' | 'CAUTION' | 'HIGH_RISK'
  headline: string
  impact100UsdPct: number
  impact1000UsdPct: number
  signals: SafetySignal[]
}

export function computeSafetyVerdict(
  token: TokenXRayData,
  onChain: OnChainMintAudit | null,
): SafetyVerdict {
  let score = token.gtScore != null ? Math.round(token.gtScore) : 55
  const signals: SafetySignal[] = []

  // 1. Liquidity depth check
  if (token.reserveUsd >= 500_000) {
    score += 10
    signals.push({
      label: 'Deep DEX Liquidity',
      detail: `$${formatCompactNumber(token.reserveUsd)} total pool reserve across Solana DEXes`,
      level: 'good',
    })
  } else if (token.reserveUsd >= 50_000) {
    signals.push({
      label: 'Moderate Liquidity',
      detail: `$${formatCompactNumber(token.reserveUsd)} pool reserve — check size before large swaps`,
      level: 'warn',
    })
  } else {
    score -= 22
    signals.push({
      label: 'Thin Liquidity Warning',
      detail: `Only $${formatCompactNumber(token.reserveUsd)} in DEX reserves — high slippage & rug risk`,
      level: 'danger',
    })
  }

  // 2. On-Chain Mint Authority verification
  const hasMintAuth =
    onChain?.exists
      ? Boolean(onChain.mintAuthority)
      : token.mintAuthorityFlag === 'yes'
  const isKnownRegulatedStable =
    token.symbol.toUpperCase() === 'USDC' || token.symbol.toUpperCase() === 'USDT'

  if (!hasMintAuth) {
    score += 8
    signals.push({
      label: 'Mint Authority Revoked',
      detail: 'Supply cannot be arbitrarily inflated by creator on-chain',
      level: 'good',
    })
  } else if (isKnownRegulatedStable) {
    signals.push({
      label: 'Regulated Issuer Mint Authority',
      detail: 'Controlled by verified stablecoin issuer reserve contract',
      level: 'good',
    })
  } else {
    score -= 18
    signals.push({
      label: 'Mint Authority Active',
      detail: 'Creator wallet can still mint new tokens and dilute holders',
      level: 'danger',
    })
  }

  // 3. Freeze Authority verification
  const hasFreezeAuth =
    onChain?.exists
      ? Boolean(onChain.freezeAuthority)
      : token.freezeAuthorityFlag === 'yes'

  if (!hasFreezeAuth) {
    score += 5
    signals.push({
      label: 'Freeze Authority Disabled',
      detail: 'Your token account cannot be frozen from selling',
      level: 'good',
    })
  } else if (isKnownRegulatedStable) {
    signals.push({
      label: 'Compliance Freeze Authority',
      detail: 'Standard regulated stablecoin compliance authority',
      level: 'warn',
    })
  } else {
    score -= 15
    signals.push({
      label: 'Freeze Authority Enabled',
      detail: 'Issuer can freeze holder accounts and block DEX sells',
      level: 'danger',
    })
  }

  // 4. Forensic On-Chain Trade Tape & Sell Pressure (from CoinGecko /pools/{pool}/trades)
  const tf = token.tradeForensics
  if (tf && tf.sampledTrades >= 8) {
    if (tf.washRiskSuspected) {
      score -= 14
      signals.push({
        label: 'Wash-Trading Pattern Suspected',
        detail: `${tf.sampledTrades} recent swaps came from only ${tf.uniqueTraders} unique wallets (${Math.round(tf.uniqueTraderRatio * 100)}% diversity)`,
        level: 'danger',
      })
    } else if (tf.sellPressurePct >= 70) {
      score -= 10
      signals.push({
        label: 'Heavy Recent Sell Pressure',
        detail: `${tf.sellPressurePct.toFixed(0)}% of recent DEX volume is sell-side (${tf.whaleSellsCount} large dump${tf.whaleSellsCount === 1 ? '' : 's'})`,
        level: 'danger',
      })
    } else if (tf.sellPressurePct <= 48 && tf.uniqueTraders >= 10) {
      score += 4
      signals.push({
        label: 'Organic Buy Accumulation',
        detail: `${(100 - tf.sellPressurePct).toFixed(0)}% buy-side volume across ${tf.uniqueTraders} distinct traders`,
        level: 'good',
      })
    } else {
      signals.push({
        label: 'Balanced Two-Way Orderflow',
        detail: `${tf.buyCount} buys vs ${tf.sellCount} sells across ${tf.uniqueTraders} unique wallets`,
        level: 'good',
      })
    }
  }

  // 5. Liquidity-to-FDV ratio
  if (token.fdvUsd > 0 && token.reserveUsd > 0) {
    const liqToFdv = (token.reserveUsd / token.fdvUsd) * 100
    if (liqToFdv < 1.0 && !isKnownRegulatedStable) {
      score -= 8
      signals.push({
        label: 'Low Liquidity / FDV Ratio',
        detail: `Pool reserve backs only ${liqToFdv.toFixed(2)}% of fully diluted valuation`,
        level: 'warn',
      })
    } else {
      signals.push({
        label: 'Healthy Reserve Ratio',
        detail: `Liquidity represents ${liqToFdv.toFixed(1)}% of FDV ($${formatCompactNumber(token.fdvUsd)})`,
        level: 'good',
      })
    }
  }

  // 6. Holder breadth
  if (token.holdersCount != null) {
    if (token.holdersCount >= 5_000) {
      score += 4
      signals.push({
        label: 'Broad Holder Distribution',
        detail: `${token.holdersCount.toLocaleString()} on-chain holders indexed by CoinGecko`,
        level: 'good',
      })
    } else if (token.holdersCount < 250) {
      score -= 10
      signals.push({
        label: 'Concentrated Early Holder Base',
        detail: `Only ${token.holdersCount.toLocaleString()} holders — vulnerable to whale dumps`,
        level: 'danger',
      })
    }
  }

  const dangerSignals = signals.filter((s) => s.level === 'danger')
  const warnSignals = signals.filter((s) => s.level === 'warn')

  // Never output a 99/100 rubber-stamp score, and never call a token SAFE if a hard red flag fired
  let clamped = Math.max(8, Math.min(94, score))
  if (dangerSignals.length >= 2) {
    clamped = Math.min(clamped, 46)
  } else if (dangerSignals.length === 1) {
    clamped = Math.min(clamped, 68)
  } else if (warnSignals.length >= 2) {
    clamped = Math.min(clamped, 82)
  }

  const halfSideReserve = Math.max(token.reserveUsd * 0.5, 1)
  const impact100UsdPct = Math.min(99.9, (100 / halfSideReserve) * 100)
  const impact1000UsdPct = Math.min(99.9, (1000 / halfSideReserve) * 100)

  let grade: SafetyVerdict['grade'] = 'SAFE'
  let headline = 'Locked supply and deep DEX liquidity.'
  if (clamped < 48) {
    grade = 'HIGH_RISK'
    headline = dangerSignals[0]
      ? `${dangerSignals[0].label} — size down or avoid.`
      : 'Thin liquidity or active creator authorities.'
  } else if (clamped < 72) {
    grade = 'CAUTION'
    headline = dangerSignals[0]
      ? `Solid base liquidity, but ${dangerSignals[0].label.toLowerCase()}.`
      : warnSignals[0]
        ? `${warnSignals[0].label} — check slippage before swapping.`
        : 'Mixed liquidity and orderflow signals.'
  } else if (warnSignals.length > 0) {
    headline = `Locked mint controls and $${formatCompactNumber(token.reserveUsd)} pool depth.`
  }

  return {
    score: clamped,
    grade,
    headline,
    impact100UsdPct,
    impact1000UsdPct,
    signals,
  }
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  if (abs >= 1) return value.toFixed(2)
  if (abs >= 0.0001) return value.toFixed(5)
  return value.toExponential(2)
}

export function formatUsdPrice(price: number): string {
  if (!Number.isFinite(price) || price === 0) return '$0.00'
  if (price >= 1000) return `$${price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
  if (price >= 1) return `$${price.toFixed(3)}`
  if (price >= 0.001) return `$${price.toFixed(5)}`
  return `$${price.toFixed(8)}`
}
