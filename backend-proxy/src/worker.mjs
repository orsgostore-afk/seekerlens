/**
 * SeekerLens Production Edge Proxy & Cryptographic Seeker SGT Verifier
 *
 * - Keeps COINGECKO_API_KEY strictly server-side (zero API key bytes inside the Android APK)
 * - Stale-While-Revalidate (SWR) edge cache so rate-limit spikes never break mobile UX
 * - Forensic DEX Trade Tape & Wash-Trade / Sell-Pressure Analyzer (/pools/{pool}/trades)
 * - Multi-Token Wallet Portfolio & Liquidity Hygiene X-Ray (/tokens/multi/{addresses})
 * - Two-pronged Cryptographic Ed25519 + Token-2022 Seeker Genesis Token (SGT) Verifier
 */

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export const SEEKER_SGT_AUTHORITY = 'GT2zuHVaZQYZSyQMgJPLzvkmyztfyXg2NJunqFp4p3A4'
export const SEEKER_SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

const ATTRIBUTION = {
  text: 'Data provided by CoinGecko',
  url: 'https://www.coingecko.com/en/api?utm_source=seekerlens&utm_medium=referral',
}

// Fresh + Stale-While-Revalidate memory store + in-flight request coalescing
const memoryCache = new Map()
const inflightMap = new Map()
let anonGtChain = Promise.resolve()

function getCached(key, allowStale = false) {
  const hit = memoryCache.get(key)
  if (!hit) return null
  const now = Date.now()
  if (now <= hit.expiresAt) {
    return { value: hit.value, stale: false }
  }
  if (allowStale && now <= hit.staleUntil) {
    return { value: hit.value, stale: true }
  }
  if (now > hit.staleUntil) {
    memoryCache.delete(key)
  }
  return null
}

function setCached(key, value, ttlMs = 30_000, staleGraceMs = 300_000) {
  if (memoryCache.size > 600) {
    const oldestKey = memoryCache.keys().next().value
    if (oldestKey) memoryCache.delete(oldestKey)
  }
  const now = Date.now()
  memoryCache.set(key, {
    value,
    expiresAt: now + ttlMs,
    staleUntil: now + ttlMs + staleGraceMs,
  })
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  })
}

export function decodeBase58(input) {
  if (!input || typeof input !== 'string') {
    throw new Error('Invalid base58 string')
  }
  const bytes = [0]
  for (let i = 0; i < input.length; i++) {
    const charIndex = BASE58_ALPHABET.indexOf(input[i])
    if (charIndex === -1) {
      throw new Error(`Invalid base58 character: ${input[i]}`)
    }
    let carry = charIndex
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58
      bytes[j] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  for (let k = 0; k < input.length && input[k] === '1'; k++) {
    bytes.push(0)
  }
  return new Uint8Array(bytes.reverse())
}

function decodeSignatureBytes(sig) {
  if (Array.isArray(sig)) {
    return new Uint8Array(sig)
  }
  if (typeof sig !== 'string') {
    throw new Error('Signature must be base64, hex, or byte array')
  }
  if (/^[0-9a-fA-F]{128}$/.test(sig)) {
    const out = new Uint8Array(64)
    for (let i = 0; i < 64; i++) {
      out[i] = parseInt(sig.slice(i * 2, i * 2 + 2), 16)
    }
    return out
  }
  if (/^\d+(,\d+){63}$/.test(sig)) {
    return new Uint8Array(sig.split(',').map((n) => Number(n)))
  }
  const bin = atob(sig)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

async function cgFetch(path, env, ttlMs = 30_000) {
  const cacheKey = `cg:${path}`
  const fresh = getCached(cacheKey, false)
  if (fresh) {
    return { data: fresh.value, fromCache: true, stale: false }
  }

  const proKey = env?.COINGECKO_PRO_API_KEY || ''
  const demoKey = env?.COINGECKO_API_KEY || env?.COINGECKO_DEMO_API_KEY || ''

  const isOnchainPath = path.startsWith('/onchain/')
  let targetUrl
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'SeekerLens-Proxy/1.1',
  }

  if (proKey) {
    targetUrl = `https://pro-api.coingecko.com/api/v3${path}`
    headers['x-cg-pro-api-key'] = proKey
  } else if (demoKey) {
    targetUrl = `https://api.coingecko.com/api/v3${path}`
    headers['x-cg-demo-api-key'] = demoKey
  } else if (isOnchainPath) {
    // Seamless zero-config fallback to CoinGecko's public GeckoTerminal v2 on-chain API (identical JSON:API schema)
    const gtPath = path.slice('/onchain'.length)
    targetUrl = `https://api.geckoterminal.com/api/v2${gtPath}`
    headers.Accept = 'application/json;version=20230302'
  } else {
    targetUrl = `https://api.coingecko.com/api/v3${path}`
  }

  if (inflightMap.has(cacheKey)) {
    return inflightMap.get(cacheKey)
  }

  const isAnonGt = !proKey && !demoKey && isOnchainPath

  const runFetch = (async () => {
    try {
      let lastStatus = 0
      let lastErrText = ''
      for (let attempt = 0; attempt < 3; attempt++) {
        if (isAnonGt) {
          // Pace anonymous GeckoTerminal calls (~400ms apart) so cold-cache bursts don't trip 5-req/10s burst guard
          await new Promise((resolve) => {
            anonGtChain = anonGtChain.then(
              () => new Promise((r) => setTimeout(() => { resolve(); r() }, 420)),
            )
          })
        }
        const res = await fetch(targetUrl, { headers })
        if (res.ok) {
          const data = await res.json()
          setCached(cacheKey, data, ttlMs)
          return { data, fromCache: false, stale: false }
        }
        lastStatus = res.status
        lastErrText = await res.text().catch(() => '')
        if (res.status === 429) {
          const staleHit = getCached(cacheKey, true)
          if (staleHit) {
            return { data: staleHit.value, fromCache: true, stale: true }
          }
          if (attempt < 2) {
            const retryHeader = Number(res.headers.get('retry-after') || 0)
            const waitMs =
              retryHeader > 0 ? Math.min(retryHeader * 1000, 15_000) : (attempt + 1) * 6_500
            await new Promise((r) => setTimeout(r, waitMs))
            continue
          }
        }
        break
      }

      const staleHit = getCached(cacheKey, true)
      if (staleHit) {
        return { data: staleHit.value, fromCache: true, stale: true }
      }
      throw new Error(`CoinGecko upstream ${lastStatus}: ${lastErrText.slice(0, 220)}`)
    } catch (err) {
      const staleHit = getCached(cacheKey, true)
      if (staleHit) {
        return { data: staleHit.value, fromCache: true, stale: true }
      }
      throw err
    } finally {
      inflightMap.delete(cacheKey)
    }
  })()

  inflightMap.set(cacheKey, runFetch)
  return runFetch
}

function parsePoolList(raw) {
  const list = raw?.data || []
  const included = raw?.included || []
  const tokenMap = new Map()
  const dexMap = new Map()

  for (const item of included) {
    if (item?.type === 'token') {
      tokenMap.set(item.id, item.attributes || {})
    } else if (item?.type === 'dex') {
      dexMap.set(item.id, item.attributes || {})
    }
  }

  return list.slice(0, 14).map((pool) => {
    const attr = pool.attributes || {}
    const baseTokenId = pool.relationships?.base_token?.data?.id || ''
    const dexId = pool.relationships?.dex?.data?.id || ''
    const baseToken = tokenMap.get(baseTokenId) || {}
    const dex = dexMap.get(dexId) || {}
    const baseMint = baseToken.address || baseTokenId.replace(/^solana_/, '')

    return {
      poolAddress: attr.address || '',
      name: attr.name || baseToken.symbol || 'Solana Pool',
      baseTokenAddress: baseMint,
      baseTokenName: baseToken.name || attr.name?.split(' / ')[0] || 'Unknown',
      baseTokenSymbol: baseToken.symbol || attr.name?.split(' / ')[0] || 'SPL',
      baseTokenImage: baseToken.image_url || null,
      dexName: dex.name || dexId || 'Solana DEX',
      priceUsd: Number(attr.base_token_price_usd || 0),
      priceChange24h: Number(attr.price_change_percentage?.h24 || 0),
      priceChange1h: Number(attr.price_change_percentage?.h1 || 0),
      volume24hUsd: Number(attr.volume_usd?.h24 || 0),
      reserveUsd: Number(attr.reserve_in_usd || 0),
      fdvUsd: Number(attr.fdv_usd || 0),
      poolCreatedAt: attr.pool_created_at || null,
      txns24hBuys: Number(attr.transactions?.h24?.buys || 0),
      txns24hSells: Number(attr.transactions?.h24?.sells || 0),
    }
  })
}

function summarizePoolTrades(rawTrades, targetMint, reserveUsd = 0) {
  const rows = rawTrades?.data || []
  if (!Array.isArray(rows) || rows.length === 0) {
    return null
  }

  let buyVolumeUsd = 0
  let sellVolumeUsd = 0
  let buyCount = 0
  let sellCount = 0
  let whaleSellsCount = 0
  let largestTradeUsd = 0
  const uniqueWallets = new Set()
  const recentTrades = []

  const whaleThreshold = Math.max(1_000, reserveUsd > 0 ? reserveUsd * 0.005 : 2_500)
  const mintLower = String(targetMint || '').toLowerCase()

  for (const item of rows.slice(0, 60)) {
    const a = item?.attributes || {}
    const fromAddr = String(a.from_token_address || '').toLowerCase()
    const toAddr = String(a.to_token_address || '').toLowerCase()
    const kind =
      toAddr === mintLower
        ? 'buy'
        : fromAddr === mintLower
          ? 'sell'
          : a.kind === 'sell'
            ? 'sell'
            : 'buy'
    const volUsd = Number(a.volume_in_usd || 0)
    const creator = a.tx_from_address || ''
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
      const boughtTarget =
        toAddr === mintLower || (toAddr !== mintLower && fromAddr !== mintLower && kind === 'buy')
      recentTrades.push({
        txHash: a.tx_hash || '',
        kind,
        volumeUsd: volUsd,
        tokenAmount: Number(
          boughtTarget ? a.to_token_amount || 0 : a.from_token_amount || 0,
        ),
        priceUsd: Number(
          boughtTarget ? a.price_to_in_usd || 0 : a.price_from_in_usd || 0,
        ),
        maker: creator,
        timestamp: a.block_timestamp || null,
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

async function handleRadar(env) {
  const [trendingRes, newPoolsRes, pricesRes, skrRes] = await Promise.allSettled([
    cgFetch('/onchain/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1', env, 45_000),
    cgFetch('/onchain/networks/solana/new_pools?include=base_token,quote_token,dex&page=1', env, 45_000),
    cgFetch(
      '/simple/price?ids=solana,usd-coin,bonk,jupiter-exchange-solana&vs_currencies=usd,thb,eur,sgd,jpy,vnd&include_24hr_change=true',
      env,
      30_000,
    ),
    cgFetch(`/onchain/networks/solana/tokens/${SEEKER_SKR_MINT}`, env, 45_000),
  ])

  const trendingPools =
    trendingRes.status === 'fulfilled' ? parsePoolList(trendingRes.value.data) : []
  const newPools =
    newPoolsRes.status === 'fulfilled' ? parsePoolList(newPoolsRes.value.data) : []
  const simplePrices =
    pricesRes.status === 'fulfilled' ? pricesRes.value.data : {}

  let skrToken = null
  if (skrRes.status === 'fulfilled') {
    const a = skrRes.value.data?.data?.attributes || {}
    skrToken = {
      address: SEEKER_SKR_MINT,
      name: a.name || 'Seeker',
      symbol: a.symbol || 'SKR',
      imageUrl: a.image_url || null,
      priceUsd: Number(a.price_usd || 0),
      reserveUsd: Number(a.total_reserve_in_usd || 0),
      volume24hUsd: Number(a.volume_usd?.h24 || 0),
      fdvUsd: Number(a.fdv_usd || 0),
    }
  }

  return jsonResponse({
    ok: true,
    updatedAt: new Date().toISOString(),
    attribution: ATTRIBUTION,
    benchmarks: simplePrices,
    skrToken,
    trendingPools,
    newPools,
  })
}

async function handleTokenXRay(address, url, env) {
  if (!BASE58_REGEX.test(address)) {
    return jsonResponse({ ok: false, error: 'Invalid Solana mint address format' }, 400)
  }

  const timeframe = ['minute', 'hour', 'day'].includes(url.searchParams.get('timeframe'))
    ? url.searchParams.get('timeframe')
    : 'hour'

  const [marketRes, infoRes] = await Promise.allSettled([
    cgFetch(`/onchain/networks/solana/tokens/${address}?include=top_pools`, env, 30_000),
    cgFetch(`/onchain/networks/solana/tokens/${address}/info`, env, 60_000),
  ])

  if (marketRes.status === 'rejected' && infoRes.status === 'rejected') {
    return jsonResponse(
      {
        ok: false,
        error: `Token not indexed on CoinGecko Solana DEX pools yet (${marketRes.reason?.message || 'not found'})`,
        attribution: ATTRIBUTION,
      },
      404,
    )
  }

  const mData = marketRes.status === 'fulfilled' ? marketRes.value.data?.data || {} : {}
  const mAttr = mData.attributes || {}
  const mRelPools = mData.relationships?.top_pools?.data || []
  const mInc = marketRes.status === 'fulfilled' ? marketRes.value.data?.included || [] : []
  const iAttr = infoRes.status === 'fulfilled' ? infoRes.value.data?.data?.attributes || {} : {}

  let rawPools = mInc.filter((x) => x?.type === 'pool')
  if (rawPools.length === 0) {
    try {
      const poolsFallback = await cgFetch(
        `/onchain/networks/solana/tokens/${address}/pools?page=1`,
        env,
        45_000,
      )
      rawPools = poolsFallback.data?.data || []
    } catch {
      rawPools = []
    }
  }

  const topPools = rawPools
    .map((p) => {
      const pa = p.attributes || {}
      const addr = pa.address || String(p.id || '').replace(/^solana_/, '')
      return {
        address: addr,
        name: pa.name || '',
        reserveUsd: Number(pa.reserve_in_usd || 0),
        volume24hUsd: Number(pa.volume_usd?.h24 || 0),
        priceChange24h: Number(pa.price_change_percentage?.h24 || 0),
        poolCreatedAt: pa.pool_created_at || null,
        buys24h: Number(pa.transactions?.h24?.buys || 0),
        sells24h: Number(pa.transactions?.h24?.sells || 0),
      }
    })
    .filter((p) => Boolean(p.address))
    .sort((a, b) => b.volume24hUsd * 2 + b.reserveUsd * 0.25 - (a.volume24hUsd * 2 + a.reserveUsd * 0.25))

  const priceUsd = Number(mAttr.price_usd || 0)
  const reserveUsd = Number(mAttr.total_reserve_in_usd || topPools[0]?.reserveUsd || 0)
  const volume24hUsd = Number(mAttr.volume_usd?.h24 || topPools[0]?.volume24hUsd || 0)
  const fdvUsd = Number(mAttr.fdv_usd || 0)
  const marketCapUsd = Number(mAttr.market_cap_usd || 0)
  const gtScore = iAttr.gt_score != null ? Number(iAttr.gt_score) : null

  const fallbackRelPool = mRelPools[0]?.id
    ? String(mRelPools[0].id).replace(/^solana_/, '')
    : null
  const tokenSymUpper = String(mAttr.symbol || iAttr.symbol || '').toUpperCase()
  const baseMatchedPool = topPools.find(
    (p) =>
      p.volume24hUsd > 1_000 &&
      tokenSymUpper &&
      p.name.toUpperCase().startsWith(`${tokenSymUpper} /`),
  )
  const activePool = baseMatchedPool || topPools.find((p) => p.volume24hUsd > 0) || topPools[0]
  const primaryPoolAddress = activePool?.address || fallbackRelPool || null
  let ohlcv = []
  let tradeForensics = null

  if (primaryPoolAddress) {
    const [ohlcvRes, tradesRes] = await Promise.allSettled([
      cgFetch(
        `/onchain/networks/solana/pools/${primaryPoolAddress}/ohlcv/${timeframe}`,
        env,
        45_000,
      ),
      cgFetch(
        `/onchain/networks/solana/pools/${primaryPoolAddress}/trades`,
        env,
        25_000,
      ),
    ])

    if (ohlcvRes.status === 'fulfilled') {
      const list = ohlcvRes.value.data?.data?.attributes?.ohlcv_list || []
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
      tradeForensics = summarizePoolTrades(tradesRes.value.data, address, reserveUsd)
    }
  }

  return jsonResponse({
    ok: true,
    updatedAt: new Date().toISOString(),
    attribution: ATTRIBUTION,
    token: {
      address,
      name: mAttr.name || iAttr.name || 'Solana Token',
      symbol: mAttr.symbol || iAttr.symbol || 'SPL',
      decimals: mAttr.decimals ?? iAttr.decimals ?? null,
      imageUrl: mAttr.image_url || iAttr.image_url || null,
      coingeckoCoinId: mAttr.coingecko_coin_id || iAttr.coingecko_coin_id || null,
      priceUsd,
      reserveUsd,
      volume24hUsd,
      fdvUsd,
      marketCapUsd,
      gtScore,
      gtScoreDetails: iAttr.gt_score_details || null,
      holdersCount: iAttr.holders?.count ?? null,
      holdersDistribution: iAttr.holders?.distribution_percentage || null,
      mintAuthorityFlag: iAttr.mint_authority ?? null,
      freezeAuthorityFlag: iAttr.freeze_authority ?? null,
      isHoneypotFlag: iAttr.is_honeypot ?? null,
      description: iAttr.description ? String(iAttr.description).slice(0, 360) : null,
      websites: iAttr.websites || [],
      topPools: topPools.slice(0, 4),
      primaryPoolAddress,
      ohlcv,
      tradeForensics,
      timeframe,
    },
  })
}

async function handleRates(url, env) {
  const customMint = url.searchParams.get('mint')
  const [pricesRes, skrRes] = await Promise.allSettled([
    cgFetch(
      '/simple/price?ids=solana,usd-coin,bonk,jupiter-exchange-solana&vs_currencies=usd,thb,eur,sgd,jpy,vnd&include_24hr_change=true',
      env,
      25_000,
    ),
    cgFetch(`/onchain/networks/solana/tokens/${SEEKER_SKR_MINT}`, env, 45_000),
  ])

  const fiatRates = pricesRes.status === 'fulfilled' ? pricesRes.value.data : {}
  let skrUsd = 0
  let skrReserveUsd = 0
  if (skrRes.status === 'fulfilled') {
    const sa = skrRes.value.data?.data?.attributes || {}
    skrUsd = Number(sa.price_usd || 0)
    skrReserveUsd = Number(sa.total_reserve_in_usd || 0)
  }

  let customToken = null
  if (customMint && BASE58_REGEX.test(customMint)) {
    try {
      const tRes = await cgFetch(`/onchain/networks/solana/tokens/${customMint}`, env, 25_000)
      const a = tRes.data?.data?.attributes || {}
      customToken = {
        address: customMint,
        name: a.name || 'Custom SPL',
        symbol: a.symbol || 'SPL',
        decimals: a.decimals ?? 6,
        priceUsd: Number(a.price_usd || 0),
        reserveUsd: Number(a.total_reserve_in_usd || 0),
        volume24hUsd: Number(a.volume_usd?.h24 || 0),
      }
    } catch {
      customToken = null
    }
  }

  return jsonResponse({
    ok: true,
    updatedAt: new Date().toISOString(),
    attribution: ATTRIBUTION,
    fiatRates,
    skrMarket: {
      mint: SEEKER_SKR_MINT,
      priceUsd: skrUsd,
      reserveUsd: skrReserveUsd,
    },
    customToken,
  })
}

async function solanaRpc(rpcUrl, method, params) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${res.status}`)
  }
  const body = await res.json()
  if (body.error) {
    throw new Error(body.error.message || 'Solana RPC error')
  }
  return body.result
}

async function handleWalletXRay(request, env) {
  let body
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const publicKey = String(body?.publicKey || '').trim()
  if (!BASE58_REGEX.test(publicKey)) {
    return jsonResponse({ ok: false, error: 'Valid Solana publicKey is required' }, 400)
  }

  const rpcUrl = env?.SOLANA_MAINNET_RPC || 'https://api.mainnet-beta.solana.com'
  const [balRes, splRes, t22Res, solPriceRes] = await Promise.all([
    solanaRpc(rpcUrl, 'getBalance', [publicKey]),
    solanaRpc(rpcUrl, 'getTokenAccountsByOwner', [
      publicKey,
      { programId: TOKEN_PROGRAM_ID },
      { encoding: 'jsonParsed' },
    ]),
    solanaRpc(rpcUrl, 'getTokenAccountsByOwner', [
      publicKey,
      { programId: TOKEN_2022_PROGRAM_ID },
      { encoding: 'jsonParsed' },
    ]),
    cgFetch('/simple/price?ids=solana&vs_currencies=usd,thb', env, 30_000),
  ])

  const solBalance = Number(balRes?.value || 0) / 1e9
  const solUsdPrice = Number(solPriceRes.data?.solana?.usd || 0)
  const solValueUsd = solBalance * solUsdPrice

  const rawHoldings = new Map()
  for (const [programLabel, list] of [
    ['spl-token', splRes?.value || []],
    ['token-2022', t22Res?.value || []],
  ]) {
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
  const cgTokenMap = new Map()

  if (topMints.length > 0) {
    try {
      const csv = topMints.map((h) => h.mint).join(',')
      const multiRes = await cgFetch(
        `/onchain/networks/solana/tokens/multi/${encodeURIComponent(csv)}`,
        env,
        35_000,
      )
      for (const item of multiRes.data?.data || []) {
        const a = item?.attributes || {}
        if (a.address) {
          cgTokenMap.set(a.address, a)
        }
      }
    } catch {
      // Fallback: leave unpriced tokens marked unindexed
    }
  }

  let splTotalUsd = 0
  let riskyHoldingsCount = 0
  const holdings = topMints
    .map((h) => {
      const cg = cgTokenMap.get(h.mint)
      const priceUsd = Number(cg?.price_usd || 0)
      const reserveUsd = Number(cg?.total_reserve_in_usd || 0)
      const valueUsd = h.uiAmount * priceUsd
      splTotalUsd += valueUsd
      const liquidityFlag =
        !cg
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
        symbol: cg?.symbol || `${h.mint.slice(0, 4)}..`,
        name: cg?.name || 'Unindexed SPL Token',
        imageUrl: cg?.image_url || null,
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
  const hygieneScore = Math.max(
    25,
    100 - riskyHoldingsCount * 14,
  )

  return jsonResponse({
    ok: true,
    updatedAt: new Date().toISOString(),
    attribution: ATTRIBUTION,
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
  })
}

async function handleSeekerVerify(request, env) {
  let body
  try {
    body = await request.json()
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400)
  }

  const { publicKey, message, signature } = body || {}
  if (!publicKey || !BASE58_REGEX.test(publicKey) || !message || !signature) {
    return jsonResponse({ ok: false, error: 'publicKey, message, and signature are required' }, 400)
  }

  let signatureVerified = false
  try {
    const pubKeyBytes = decodeBase58(publicKey)
    const sigBytes = decodeSignatureBytes(signature)
    const msgBytes = new TextEncoder().encode(String(message))

    if (pubKeyBytes.length === 32 && sigBytes.length === 64) {
      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        pubKeyBytes,
        { name: 'Ed25519' },
        false,
        ['verify'],
      )
      signatureVerified = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes, msgBytes)
    }
  } catch (err) {
    return jsonResponse(
      { ok: false, error: `Ed25519 verification failed: ${err?.message || 'invalid signature'}` },
      400,
    )
  }

  if (!signatureVerified) {
    return jsonResponse({ ok: false, error: 'Wallet signature cryptographic check failed' }, 401)
  }

  const rpcUrl = env?.SOLANA_MAINNET_RPC || 'https://api.mainnet-beta.solana.com'
  const sgtMints = []
  let token2022Count = 0
  let skrBalance = 0

  try {
    const [t22Accounts, skrAccounts] = await Promise.all([
      solanaRpc(rpcUrl, 'getTokenAccountsByOwner', [
        publicKey,
        { programId: TOKEN_2022_PROGRAM_ID },
        { encoding: 'jsonParsed' },
      ]),
      solanaRpc(rpcUrl, 'getTokenAccountsByOwner', [
        publicKey,
        { mint: SEEKER_SKR_MINT },
        { encoding: 'jsonParsed' },
      ]),
    ])

    const candidateMints = []
    for (const item of t22Accounts?.value || []) {
      const info = item?.account?.data?.parsed?.info
      const amount = Number(info?.tokenAmount?.amount || 0)
      const decimals = Number(info?.tokenAmount?.decimals ?? 0)
      if (amount > 0) {
        token2022Count++
        if (decimals === 0 && info?.mint) {
          candidateMints.push(info.mint)
        }
      }
    }

    if (candidateMints.length > 0) {
      const mintInfos = await solanaRpc(rpcUrl, 'getMultipleAccounts', [
        candidateMints.slice(0, 10),
        { encoding: 'jsonParsed' },
      ])
      mintInfos?.value?.forEach((acc, idx) => {
        const serialized = JSON.stringify(acc?.data || {})
        if (serialized.includes(SEEKER_SGT_AUTHORITY)) {
          sgtMints.push(candidateMints[idx])
        }
      })
    }

    for (const item of skrAccounts?.value || []) {
      const uiAmount = Number(item?.account?.data?.parsed?.info?.tokenAmount?.uiAmount || 0)
      skrBalance += uiAmount
    }
  } catch {
    // Non-fatal if public mainnet RPC rate-limits; cryptographic Ed25519 signature proof still verified
  }

  const isSeekerGenesisHolder = sgtMints.length > 0
  return jsonResponse({
    ok: true,
    signatureVerified: true,
    publicKey,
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
  })
}

export async function handleRequest(request, env = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '') || '/'

  try {
    if (path === '/' || path === '/health') {
      return jsonResponse({
        ok: true,
        service: 'seekerlens-coingecko-proxy',
        version: '1.1.0',
        keyConfigured: Boolean(
          env?.COINGECKO_API_KEY || env?.COINGECKO_DEMO_API_KEY || env?.COINGECKO_PRO_API_KEY,
        ),
        cacheEntries: memoryCache.size,
        capabilities: [
          'radar',
          'token-xray',
          'pool-ohlcv',
          'pool-trade-forensics',
          'multi-fiat-rates',
          'wallet-hygiene-xray',
          'ed25519-sgt-verifier',
        ],
        attribution: ATTRIBUTION,
      })
    }

    if (request.method === 'GET' && path === '/api/coingecko/radar') {
      return await handleRadar(env)
    }

    if (request.method === 'GET' && path.startsWith('/api/coingecko/token/')) {
      const address = decodeURIComponent(path.slice('/api/coingecko/token/'.length))
      return await handleTokenXRay(address, url, env)
    }

    if (request.method === 'GET' && path === '/api/coingecko/rates') {
      return await handleRates(url, env)
    }

    if (request.method === 'POST' && path === '/api/wallet/xray') {
      return await handleWalletXRay(request, env)
    }

    if (request.method === 'POST' && path === '/api/seeker/verify') {
      return await handleSeekerVerify(request, env)
    }

    return jsonResponse({ ok: false, error: `Route not found: ${request.method} ${path}` }, 404)
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: err?.message || 'Unexpected proxy error',
        attribution: ATTRIBUTION,
      },
      502,
    )
  }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env)
  },
}
