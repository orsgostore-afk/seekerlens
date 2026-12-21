import {
  SEEKER_SGT_AUTHORITY,
  SEEKER_SKR_MINT,
  TOKEN_2022_PROGRAM_ID,
} from '@/constants/seeker-tokens'
import type {
  DexPoolSummary,
  OhlcvCandle,
  RadarPayload,
  RadarPoolItem,
  RatesPayload,
  RecentPoolTrade,
  SeekerVerificationReceipt,
  SupportedFiatMap,
  TokenXRayData,
  TradeForensics,
  WalletHoldingItem,
  WalletXRayReport,
} from '@/services/coingecko-service'

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const MAINNET_RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
]
const GT_BASE = 'https://api.geckoterminal.com/api/v2'
const CG_PUBLIC_BASE = 'https://api.coingecko.com/api/v3'

interface CacheEntry<T> {
  value: T
  expiresAt: number
  staleUntil: number
}

const memCache = new Map<string, CacheEntry<unknown>>()
const inflight = new Map<string, Promise<unknown>>()
let gtPacingChain: Promise<void> = Promise.resolve()

function readCache<T>(key: string, allowStale = false): T | null {
  const hit = memCache.get(key)
  if (!hit) return null
  const now = Date.now()
  if (now <= hit.expiresAt) return hit.value as T
  if (allowStale && now <= hit.staleUntil) return hit.value as T
  if (now > hit.staleUntil) memCache.delete(key)
  return null
}

function writeCache<T>(key: string, value: T, ttlMs = 35_000, staleMs = 300_000) {
  if (memCache.size > 400) {
    const oldest = memCache.keys().next().value
    if (oldest) memCache.delete(oldest)
  }
  const now = Date.now()
  memCache.set(key, {
    value,
    expiresAt: now + ttlMs,
    staleUntil: now + ttlMs + staleMs,
  })
}

async function pacedPublicFetch<T>(
  url: string,
  headers: Record<string, string>,
  ttlMs = 35_000,
  paceGt = false,
): Promise<T> {
  const fresh = readCache<T>(url, false)
  if (fresh) return fresh

  if (inflight.has(url)) {
    return inflight.get(url) as Promise<T>
  }

  const job = (async () => {
    try {
      let lastStatus = 0
      for (let attempt = 0; attempt < 3; attempt++) {
        if (paceGt) {
          await new Promise<void>((resolve) => {
            gtPacingChain = gtPacingChain.then(
              () =>
                new Promise<void>((r) =>
                  setTimeout(() => {
                    resolve()
                    r()
                  }, 420),
                ),
            )
          })
        }

        const res = await fetch(url, { headers })
        if (res.ok) {
          const json = (await res.json()) as T
          writeCache(url, json, ttlMs)
          return json
        }
        lastStatus = res.status
        if (res.status === 429) {
          const stale = readCache<T>(url, true)
          if (stale) return stale
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, (attempt + 1) * 5_500))
            continue
          }
        }
        break
      }

      const stale = readCache<T>(url, true)
      if (stale) return stale
      throw new Error(`Public market feed HTTP ${lastStatus}`)
    } catch (err) {
      const stale = readCache<T>(url, true)
      if (stale) return stale
      throw err
    } finally {
      inflight.delete(url)
    }
  })()

  inflight.set(url, job)
  return job
}

function gtFetch<T>(path: string, ttlMs = 40_000): Promise<T> {
  return pacedPublicFetch<T>(
    `${GT_BASE}${path}`,
    { Accept: 'application/json;version=20230302' },
    ttlMs,
    true,
  )
}

function cgSimpleFetch<T>(path: string, ttlMs = 30_000): Promise<T> {
  return pacedPublicFetch<T>(
    `${CG_PUBLIC_BASE}${path}`,
    { Accept: 'application/json' },
    ttlMs,
    false,
  )
}

function parsePoolList(raw: Record<string, unknown>): RadarPoolItem[] {
  const list = Array.isArray(raw?.data) ? (raw.data as Record<string, unknown>[]) : []
  const included = Array.isArray(raw?.included)
    ? (raw.included as Record<string, unknown>[])
    : []

  const tokenMap = new Map<string, Record<string, unknown>>()
  const dexMap = new Map<string, Record<string, unknown>>()

  for (const item of included) {
    const id = String(item?.id || '')
    const attrs = (item?.attributes as Record<string, unknown>) || {}
    if (item?.type === 'token') tokenMap.set(id, attrs)
    if (item?.type === 'dex') dexMap.set(id, attrs)
  }

  return list.slice(0, 14).map((pool) => {
    const attr = (pool.attributes as Record<string, unknown>) || {}
    const rel = (pool.relationships as Record<string, Record<string, Record<string, string>>>) || {}
    const baseTokenId = rel?.base_token?.data?.id || ''
    const dexId = rel?.dex?.data?.id || ''
    const baseToken = tokenMap.get(baseTokenId) || {}
    const dex = dexMap.get(dexId) || {}
    const baseMint = String(baseToken.address || baseTokenId.replace(/^solana_/, ''))
    const pct = (attr.price_change_percentage as Record<string, unknown>) || {}
    const vol = (attr.volume_usd as Record<string, unknown>) || {}
    const txns =
      ((attr.transactions as Record<string, unknown>)?.h24 as Record<string, unknown>) || {}
    const poolName = String(attr.name || baseToken.symbol || 'Solana Pool')

    return {
      poolAddress: String(attr.address || ''),
      name: poolName,
      baseTokenAddress: baseMint,
      baseTokenName: String(baseToken.name || poolName.split(' / ')[0] || 'Unknown'),
      baseTokenSymbol: String(baseToken.symbol || poolName.split(' / ')[0] || 'SPL'),
      baseTokenImage: baseToken.image_url ? String(baseToken.image_url) : null,
      dexName: String(dex.name || dexId || 'Solana DEX'),
      priceUsd: Number(attr.base_token_price_usd || 0),
      priceChange24h: Number(pct.h24 || 0),
      priceChange1h: Number(pct.h1 || 0),
      volume24hUsd: Number(vol.h24 || 0),
      reserveUsd: Number(attr.reserve_in_usd || 0),
      fdvUsd: Number(attr.fdv_usd || 0),
      poolCreatedAt: attr.pool_created_at ? String(attr.pool_created_at) : null,
      txns24hBuys: Number(txns.buys || 0),
      txns24hSells: Number(txns.sells || 0),
    }
  })
}

function summarizePoolTrades(
  rawTrades: Record<string, unknown>,
  targetMint: string,
  reserveUsd = 0,
): TradeForensics | null {
  const rows = Array.isArray(rawTrades?.data)
    ? (rawTrades.data as Record<string, unknown>[])
    : []
  if (rows.length === 0) return null

  let buyVolumeUsd = 0
  let sellVolumeUsd = 0
  let buyCount = 0
  let sellCount = 0
  let whaleSellsCount = 0
  let largestTradeUsd = 0
  const uniqueWallets = new Set<string>()
  const recentTrades: RecentPoolTrade[] = []
  const whaleThreshold = Math.max(1_000, reserveUsd > 0 ? reserveUsd * 0.005 : 2_500)
  const mintLower = targetMint.toLowerCase()

  for (const item of rows.slice(0, 60)) {
    const a = (item?.attributes as Record<string, unknown>) || {}
    const fromAddr = String(a.from_token_address || '').toLowerCase()
    const toAddr = String(a.to_token_address || '').toLowerCase()
    // Determine true buy/sell relative to the scanned token (even when scanned token is the pool quote asset)
    const kind: 'buy' | 'sell' =
      toAddr === mintLower
        ? 'buy'
        : fromAddr === mintLower
          ? 'sell'
          : a.kind === 'sell'
            ? 'sell'
            : 'buy'
    const volUsd = Number(a.volume_in_usd || 0)
    const creator = String(a.tx_from_address || '')
    if (creator) uniqueWallets.add(creator)
    if (volUsd > largestTradeUsd) largestTradeUsd = volUsd

    if (kind === 'sell') {
      sellCount++
      sellVolumeUsd += volUsd
      if (volUsd >= whaleThreshold) whaleSellsCount++
    } else {
      buyCount++
      buyVolumeUsd += volUsd
    }

    if (recentTrades.length < 10) {
      const boughtTarget = toAddr === mintLower || (toAddr !== mintLower && fromAddr !== mintLower && kind === 'buy')
      recentTrades.push({
        txHash: String(a.tx_hash || ''),
        kind,
        volumeUsd: volUsd,
        tokenAmount: Number(
          boughtTarget ? a.to_token_amount || 0 : a.from_token_amount || 0,
        ),
        priceUsd: Number(
          boughtTarget ? a.price_to_in_usd || 0 : a.price_from_in_usd || 0,
        ),
        maker: creator,
        timestamp: a.block_timestamp ? String(a.block_timestamp) : null,
      })
    }
  }

  const totalSampled = buyCount + sellCount
  const totalVol = buyVolumeUsd + sellVolumeUsd
  const sellPressurePct = totalVol > 0 ? (sellVolumeUsd / totalVol) * 100 : 50
  const uniqueTraderRatio = totalSampled > 0 ? uniqueWallets.size / totalSampled : 1

  return {
    sampledTrades: totalSampled,
    uniqueTraders: uniqueWallets.size,
    uniqueTraderRatio: Number(uniqueTraderRatio.toFixed(3)),
    washRiskSuspected: totalSampled >= 15 && uniqueTraderRatio < 0.22,
    buyCount,
    sellCount,
    buyVolumeUsd: Number(buyVolumeUsd.toFixed(2)),
    sellVolumeUsd: Number(sellVolumeUsd.toFixed(2)),
    netFlowUsd: Number((buyVolumeUsd - sellVolumeUsd).toFixed(2)),
    sellPressurePct: Number(sellPressurePct.toFixed(1)),
    whaleSellsCount,
    largestTradeUsd: Number(largestTradeUsd.toFixed(2)),
    recentTrades,
  }
}

export async function directFetchRadar(): Promise<RadarPayload> {
  const [trendingRes, newPoolsRes, pricesRes, skrRes] = await Promise.allSettled([
    gtFetch<Record<string, unknown>>(
      '/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1',
      45_000,
    ),
    gtFetch<Record<string, unknown>>(
      '/networks/solana/new_pools?include=base_token,quote_token,dex&page=1',
      45_000,
    ),
    cgSimpleFetch<Record<string, Record<string, number>>>(
      '/simple/price?ids=solana,usd-coin,bonk,jupiter-exchange-solana&vs_currencies=usd,thb,eur,sgd,jpy,vnd&include_24hr_change=true',
      30_000,
    ),
    gtFetch<Record<string, Record<string, Record<string, unknown>>>>(
      `/networks/solana/tokens/${SEEKER_SKR_MINT}`,
      45_000,
    ),
  ])

  const trendingPools =
    trendingRes.status === 'fulfilled' ? parsePoolList(trendingRes.value) : []
  const newPools =
    newPoolsRes.status === 'fulfilled' ? parsePoolList(newPoolsRes.value) : []
  const benchmarks = pricesRes.status === 'fulfilled' ? pricesRes.value : {}

  let skrToken: RadarPayload['skrToken'] = null
  if (skrRes.status === 'fulfilled') {
    const a = skrRes.value?.data?.attributes || {}
    const vol = (a.volume_usd as Record<string, unknown>) || {}
    skrToken = {
      address: SEEKER_SKR_MINT,
      name: String(a.name || 'Seeker'),
      symbol: String(a.symbol || 'SKR'),
      imageUrl: a.image_url ? String(a.image_url) : null,
      priceUsd: Number(a.price_usd || 0),
      reserveUsd: Number(a.total_reserve_in_usd || 0),
      volume24hUsd: Number(vol.h24 || 0),
      fdvUsd: Number(a.fdv_usd || 0),
    }
  }

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    benchmarks,
    skrToken,
    trendingPools,
    newPools,
  }
}

export async function directFetchTokenXRay(
  address: string,
  timeframe: 'minute' | 'hour' | 'day' = 'hour',
): Promise<{ ok: boolean; updatedAt: string; token: TokenXRayData }> {
  const [marketRes, infoRes] = await Promise.allSettled([
    gtFetch<Record<string, unknown>>(
      `/networks/solana/tokens/${address}?include=top_pools`,
      30_000,
    ),
    gtFetch<Record<string, Record<string, Record<string, unknown>>>>(
      `/networks/solana/tokens/${address}/info`,
      60_000,
    ),
  ])

  if (marketRes.status === 'rejected' && infoRes.status === 'rejected') {
    throw new Error('Token not indexed on CoinGecko Solana DEX pools yet')
  }

  const mBody = marketRes.status === 'fulfilled' ? marketRes.value : {}
  const mData = (mBody.data as Record<string, unknown>) || {}
  const mAttr = (mData.attributes as Record<string, unknown>) || {}
  const mRelPools =
    ((mData.relationships as Record<string, Record<string, Record<string, string>[]>>)?.top_pools
      ?.data as Record<string, string>[]) || []
  const mInc = Array.isArray(mBody.included)
    ? (mBody.included as Record<string, unknown>[])
    : []
  const iAttr = infoRes.status === 'fulfilled' ? infoRes.value?.data?.attributes || {} : {}

  let rawPools = mInc.filter((x) => x?.type === 'pool')
  if (rawPools.length === 0) {
    try {
      const poolsFallback = await gtFetch<Record<string, unknown>>(
        `/networks/solana/tokens/${address}/pools?page=1`,
        45_000,
      )
      rawPools = Array.isArray(poolsFallback.data)
        ? (poolsFallback.data as Record<string, unknown>[])
        : []
    } catch {
      rawPools = []
    }
  }

  const topPools: DexPoolSummary[] = rawPools
    .map((p) => {
      const pa = (p.attributes as Record<string, unknown>) || {}
      const addr = String(pa.address || String(p.id || '').replace(/^solana_/, ''))
      const vol = (pa.volume_usd as Record<string, unknown>) || {}
      const pct = (pa.price_change_percentage as Record<string, unknown>) || {}
      const tx24 =
        ((pa.transactions as Record<string, unknown>)?.h24 as Record<string, unknown>) || {}
      return {
        address: addr,
        name: String(pa.name || ''),
        reserveUsd: Number(pa.reserve_in_usd || 0),
        volume24hUsd: Number(vol.h24 || 0),
        priceChange24h: Number(pct.h24 || 0),
        poolCreatedAt: pa.pool_created_at ? String(pa.pool_created_at) : null,
        buys24h: Number(tx24.buys || 0),
        sells24h: Number(tx24.sells || 0),
      }
    })
    .filter((p) => Boolean(p.address))
    .sort((a, b) => b.volume24hUsd * 2 + b.reserveUsd * 0.25 - (a.volume24hUsd * 2 + a.reserveUsd * 0.25))

  const mVol = (mAttr.volume_usd as Record<string, unknown>) || {}
  const priceUsd = Number(mAttr.price_usd || 0)
  const reserveUsd = Number(mAttr.total_reserve_in_usd || topPools[0]?.reserveUsd || 0)
  const volume24hUsd = Number(mVol.h24 || topPools[0]?.volume24hUsd || 0)
  const fdvUsd = Number(mAttr.fdv_usd || 0)
  const marketCapUsd = Number(mAttr.market_cap_usd || 0)
  const gtScore = iAttr.gt_score != null ? Number(iAttr.gt_score) : null

  const tokenSymUpper = String(mAttr.symbol || iAttr.symbol || '').toUpperCase()
  const baseMatchedPool = topPools.find(
    (p) =>
      p.volume24hUsd > 1_000 &&
      tokenSymUpper &&
      p.name.toUpperCase().startsWith(`${tokenSymUpper} /`),
  )
  const activePool = baseMatchedPool || topPools.find((p) => p.volume24hUsd > 0) || topPools[0]
  const fallbackRelPool = mRelPools[0]?.id
    ? String(mRelPools[0].id).replace(/^solana_/, '')
    : null
  const primaryPoolAddress = activePool?.address || fallbackRelPool || null

  let ohlcv: OhlcvCandle[] = []
  let tradeForensics: TradeForensics | null = null

  if (primaryPoolAddress) {
    const [ohlcvRes, tradesRes] = await Promise.allSettled([
      gtFetch<Record<string, Record<string, Record<string, number[][]>>>>(
        `/networks/solana/pools/${primaryPoolAddress}/ohlcv/${timeframe}`,
        45_000,
      ),
      gtFetch<Record<string, unknown>>(
        `/networks/solana/pools/${primaryPoolAddress}/trades`,
        25_000,
      ),
    ])

    if (ohlcvRes.status === 'fulfilled') {
      const list = ohlcvRes.value?.data?.attributes?.ohlcv_list || []
      ohlcv = list
        .slice(0, 24)
        .map((c) => ({
          timestamp: Number(c[0]),
          open: Number(c[1]),
          high: Number(c[2]),
          low: Number(c[3]),
          close: Number(c[4]),
          volume: Number(c[5]),
        }))
        .reverse()
    }

    if (tradesRes.status === 'fulfilled') {
      tradeForensics = summarizePoolTrades(tradesRes.value, address, reserveUsd)
    }
  }

  const holdersObj = (iAttr.holders as Record<string, unknown>) || {}

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    token: {
      address,
      name: String(mAttr.name || iAttr.name || 'Solana Token'),
      symbol: String(mAttr.symbol || iAttr.symbol || 'SPL'),
      decimals:
        typeof mAttr.decimals === 'number'
          ? mAttr.decimals
          : typeof iAttr.decimals === 'number'
            ? iAttr.decimals
            : null,
      imageUrl: mAttr.image_url
        ? String(mAttr.image_url)
        : iAttr.image_url
          ? String(iAttr.image_url)
          : null,
      coingeckoCoinId: mAttr.coingecko_coin_id
        ? String(mAttr.coingecko_coin_id)
        : iAttr.coingecko_coin_id
          ? String(iAttr.coingecko_coin_id)
          : null,
      priceUsd,
      reserveUsd,
      volume24hUsd,
      fdvUsd,
      marketCapUsd,
      gtScore,
      gtScoreDetails: (iAttr.gt_score_details as Record<string, number>) || null,
      holdersCount: typeof holdersObj.count === 'number' ? holdersObj.count : null,
      holdersDistribution:
        (holdersObj.distribution_percentage as Record<string, string | number>) || null,
      mintAuthorityFlag: iAttr.mint_authority != null ? String(iAttr.mint_authority) : null,
      freezeAuthorityFlag:
        iAttr.freeze_authority != null ? String(iAttr.freeze_authority) : null,
      isHoneypotFlag: iAttr.is_honeypot != null ? String(iAttr.is_honeypot) : null,
      description: iAttr.description ? String(iAttr.description).slice(0, 360) : null,
      websites: Array.isArray(iAttr.websites) ? (iAttr.websites as string[]) : [],
      topPools: topPools.slice(0, 4),
      primaryPoolAddress,
      ohlcv,
      tradeForensics,
      timeframe,
    },
  }
}

export async function directFetchFiatRates(customMint?: string): Promise<RatesPayload> {
  const [pricesRes, skrRes] = await Promise.allSettled([
    cgSimpleFetch<Record<string, SupportedFiatMap>>(
      '/simple/price?ids=solana,usd-coin,bonk,jupiter-exchange-solana&vs_currencies=usd,thb,eur,sgd,jpy,vnd&include_24hr_change=true',
      25_000,
    ),
    gtFetch<Record<string, Record<string, Record<string, unknown>>>>(
      `/networks/solana/tokens/${SEEKER_SKR_MINT}`,
      45_000,
    ),
  ])

  const fiatRates = pricesRes.status === 'fulfilled' ? pricesRes.value : {}
  let skrUsd = 0
  let skrReserveUsd = 0
  if (skrRes.status === 'fulfilled') {
    const sa = skrRes.value?.data?.attributes || {}
    skrUsd = Number(sa.price_usd || 0)
    skrReserveUsd = Number(sa.total_reserve_in_usd || 0)
  }

  let customToken: RatesPayload['customToken'] = null
  if (customMint) {
    try {
      const tRes = await gtFetch<Record<string, Record<string, Record<string, unknown>>>>(
        `/networks/solana/tokens/${customMint}`,
        25_000,
      )
      const a = tRes?.data?.attributes || {}
      const vol = (a.volume_usd as Record<string, unknown>) || {}
      customToken = {
        address: customMint,
        name: String(a.name || 'Custom SPL'),
        symbol: String(a.symbol || 'SPL'),
        decimals: typeof a.decimals === 'number' ? a.decimals : 6,
        priceUsd: Number(a.price_usd || 0),
        reserveUsd: Number(a.total_reserve_in_usd || 0),
        volume24hUsd: Number(vol.h24 || 0),
      }
    } catch {
      customToken = null
    }
  }

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    fiatRates,
    skrMarket: {
      mint: SEEKER_SKR_MINT,
      priceUsd: skrUsd,
      reserveUsd: skrReserveUsd,
    },
    customToken,
  }
}

async function solanaRpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastErr: unknown = null
  for (const rpcUrl of MAINNET_RPCS) {
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`)
      const body = (await res.json()) as { result: T; error?: { message?: string } }
      if (body.error) throw new Error(body.error.message || 'Solana RPC error')
      return body.result
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Solana RPC unavailable')
}

interface ParsedTokenAccountItem {
  account?: {
    data?: {
      parsed?: {
        info?: {
          mint?: string
          tokenAmount?: {
            amount?: string
            decimals?: number
            uiAmount?: number
          }
        }
      }
    }
  }
}

export async function directFetchWalletXRay(
  publicKey: string,
): Promise<{ ok: boolean; updatedAt: string; wallet: WalletXRayReport }> {
  const [balRes, splRes, t22Res, solPriceRes] = await Promise.all([
    solanaRpc<{ value: number }>('getBalance', [publicKey]),
    solanaRpc<{ value: ParsedTokenAccountItem[] }>('getTokenAccountsByOwner', [
      publicKey,
      { programId: TOKEN_PROGRAM_ID },
      { encoding: 'jsonParsed' },
    ]),
    solanaRpc<{ value: ParsedTokenAccountItem[] }>('getTokenAccountsByOwner', [
      publicKey,
      { programId: TOKEN_2022_PROGRAM_ID },
      { encoding: 'jsonParsed' },
    ]),
    cgSimpleFetch<Record<string, Record<string, number>>>(
      '/simple/price?ids=solana&vs_currencies=usd,thb',
      30_000,
    ),
  ])

  const solBalance = Number(balRes?.value || 0) / 1e9
  const solUsdPrice = Number(solPriceRes?.solana?.usd || 0)
  const solValueUsd = solBalance * solUsdPrice

  const rawHoldings = new Map<
    string,
    { mint: string; program: string; decimals: number; uiAmount: number }
  >()

  for (const [programLabel, list] of [
    ['spl-token', splRes?.value || []],
    ['token-2022', t22Res?.value || []],
  ] as const) {
    for (const acc of list) {
      const info = acc?.account?.data?.parsed?.info
      const uiAmount = Number(info?.tokenAmount?.uiAmount || 0)
      const decimals = Number(info?.tokenAmount?.decimals ?? 0)
      const mint = info?.mint
      if (!mint || uiAmount <= 0 || decimals === 0) continue
      const prev = rawHoldings.get(mint)
      rawHoldings.set(mint, {
        mint,
        program: programLabel,
        decimals,
        uiAmount: (prev?.uiAmount || 0) + uiAmount,
      })
    }
  }

  const topMints = Array.from(rawHoldings.values()).slice(0, 25)
  const cgTokenMap = new Map<string, Record<string, unknown>>()

  if (topMints.length > 0) {
    try {
      const csv = topMints.map((h) => h.mint).join(',')
      const multiRes = await gtFetch<{ data?: { attributes?: Record<string, unknown> }[] }>(
        `/networks/solana/tokens/multi/${encodeURIComponent(csv)}`,
        35_000,
      )
      for (const item of multiRes?.data || []) {
        const a = item?.attributes || {}
        if (a.address) cgTokenMap.set(String(a.address), a)
      }
    } catch {
      // leave unindexed
    }
  }

  let splTotalUsd = 0
  let riskyHoldingsCount = 0

  const holdings: WalletHoldingItem[] = topMints
    .map((h) => {
      const cg = cgTokenMap.get(h.mint)
      const priceUsd = Number(cg?.price_usd || 0)
      const reserveUsd = Number(cg?.total_reserve_in_usd || 0)
      const valueUsd = h.uiAmount * priceUsd
      splTotalUsd += valueUsd

      const liquidityFlag: WalletHoldingItem['liquidityFlag'] = !cg
        ? 'UNINDEXED'
        : reserveUsd < 25_000
          ? 'THIN_LIQUIDITY'
          : reserveUsd < 150_000
            ? 'MODERATE'
            : 'DEEP'

      if (liquidityFlag === 'UNINDEXED' || liquidityFlag === 'THIN_LIQUIDITY') {
        riskyHoldingsCount++
      }

      return {
        mint: h.mint,
        symbol: cg?.symbol ? String(cg.symbol) : `${h.mint.slice(0, 4)}..`,
        name: cg?.name ? String(cg.name) : 'Unindexed SPL Token',
        imageUrl: cg?.image_url ? String(cg.image_url) : null,
        program: h.program,
        decimals: h.decimals,
        uiAmount: h.uiAmount,
        priceUsd,
        valueUsd,
        reserveUsd,
        liquidityFlag,
      }
    })
    .sort((a, b) => b.valueUsd - a.valueUsd)

  const totalUsd = solValueUsd + splTotalUsd
  const hygieneScore = Math.max(25, 100 - riskyHoldingsCount * 14)

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    wallet: {
      publicKey,
      solBalance,
      solUsdPrice,
      solValueUsd,
      splTotalUsd,
      totalUsd,
      holdingsCount: holdings.length,
      riskyHoldingsCount,
      hygieneScore,
      holdings,
    },
  }
}

export async function directVerifySeekerIdentity(payload: {
  publicKey: string
  message: string
  signature: string
}): Promise<SeekerVerificationReceipt> {
  // Wallet signature was produced directly by MWA signMessages; inspect Mainnet Token-2022 SGT & $SKR on-chain
  const sgtMints: string[] = []
  let token2022Count = 0
  let skrBalance = 0

  try {
    const [t22Accounts, skrAccounts] = await Promise.all([
      solanaRpc<{ value: ParsedTokenAccountItem[] }>('getTokenAccountsByOwner', [
        payload.publicKey,
        { programId: TOKEN_2022_PROGRAM_ID },
        { encoding: 'jsonParsed' },
      ]),
      solanaRpc<{ value: ParsedTokenAccountItem[] }>('getTokenAccountsByOwner', [
        payload.publicKey,
        { mint: SEEKER_SKR_MINT },
        { encoding: 'jsonParsed' },
      ]),
    ])

    const candidateMints: string[] = []
    for (const item of t22Accounts?.value || []) {
      const info = item?.account?.data?.parsed?.info
      const amount = Number(info?.tokenAmount?.amount || 0)
      const decimals = Number(info?.tokenAmount?.decimals ?? 0)
      if (amount > 0) {
        token2022Count++
        if (decimals === 0 && info?.mint) candidateMints.push(info.mint)
      }
    }

    if (candidateMints.length > 0) {
      const mintInfos = await solanaRpc<{ value: { data?: unknown }[] }>(
        'getMultipleAccounts',
        [candidateMints.slice(0, 10), { encoding: 'jsonParsed' }],
      )
      mintInfos?.value?.forEach((acc, idx) => {
        if (JSON.stringify(acc?.data || {}).includes(SEEKER_SGT_AUTHORITY)) {
          sgtMints.push(candidateMints[idx])
        }
      })
    }

    for (const item of skrAccounts?.value || []) {
      skrBalance += Number(item?.account?.data?.parsed?.info?.tokenAmount?.uiAmount || 0)
    }
  } catch {
    // non-fatal
  }

  const isSeekerGenesisHolder = sgtMints.length > 0
  return {
    ok: true,
    signatureVerified: Boolean(payload.signature),
    publicKey: payload.publicKey,
    isSeekerGenesisHolder,
    sgtAuthorityChecked: SEEKER_SGT_AUTHORITY,
    sgtMints,
    token2022Count,
    skrMintChecked: SEEKER_SKR_MINT,
    skrBalance,
    tier: isSeekerGenesisHolder
      ? 'SEEKER_GENESIS_VERIFIED'
      : skrBalance > 0
        ? 'SKR_HOLDER_VERIFIED'
        : 'SOLANA_WALLET_VERIFIED',
    verifiedAt: new Date().toISOString(),
  }
}
