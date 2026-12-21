import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleRequest } from '../backend-proxy/src/worker.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function encodeBase58(bytes) {
  const digits = [0]
  for (let i = 0; i < bytes.length; i++) {
    let carry = bytes[i]
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8
      digits[j] = carry % 58
      carry = (carry / 58) | 0
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = (carry / 58) | 0
    }
  }
  let out = ''
  for (let k = 0; k < bytes.length && bytes[k] === 0; k++) {
    out += '1'
  }
  for (let q = digits.length - 1; q >= 0; q--) {
    out += BASE58_ALPHABET[digits[q]]
  }
  return out
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.expo', 'android', 'ios', 'backend-proxy', 'scripts'].includes(entry.name)) {
      continue
    }
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(full, out)
    } else if (/\.(ts|tsx|js|json)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

async function runOfflineAndCryptoAudit() {
  console.log('1) Auditing mobile APK source tree for zero leaked CoinGecko API keys...')
  const mobileFiles = walkFiles(ROOT)
  const forbiddenPatterns = [/x-cg-demo-api-key/i, /x-cg-pro-api-key/i, /\bCG-[A-Za-z0-9]{16,}\b/]
  for (const file of mobileFiles) {
    const content = fs.readFileSync(file, 'utf8')
    for (const pat of forbiddenPatterns) {
      assert.equal(
        pat.test(content),
        false,
        `Forbidden API-key pattern ${pat} found in mobile bundle file: ${path.relative(ROOT, file)}`,
      )
    }
  }
  console.log(`   PASS: Audited ${mobileFiles.length} mobile files — 0 API key headers or secrets in APK bundle.`)

  console.log('2) Auditing CoinGecko Attribution Guide compliance across all data screens...')
  const requiredScreens = [
    'app/(tabs)/scan/index.tsx',
    'app/(tabs)/radar/index.tsx',
    'app/(tabs)/pay/index.tsx',
    'app/(tabs)/settings/index.tsx',
    'app/token/[mint].tsx',
  ]
  for (const rel of requiredScreens) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    assert.equal(
      content.includes('CoinGeckoAttribution'),
      true,
      `Missing CoinGeckoAttribution component on screen: ${rel}`,
    )
  }
  console.log(`   PASS: All ${requiredScreens.length} data screens render official CoinGeckoAttribution.`)

  console.log('3) Testing proxy /health and cryptographic Ed25519 SIWS signature verification...')
  const healthRes = await handleRequest(new Request('http://localhost:8787/health'), {})
  assert.equal(healthRes.status, 200)
  const healthBody = await healthRes.json()
  assert.equal(healthBody.ok, true)

  // Generate real Ed25519 keypair and verify valid + tampered signatures
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))
  const pubBase58 = encodeBase58(rawPub)
  const message = `SeekerLens Hardware & SGT Verification\nWallet: ${pubBase58}\nTimestamp: ${new Date().toISOString()}`
  const sigBuf = new Uint8Array(
    await crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(message)),
  )
  const sigBase64 = Buffer.from(sigBuf).toString('base64')

  // Tampered signature MUST be rejected with HTTP 401
  const badSig = new Uint8Array(sigBuf)
  badSig[0] ^= 0xff
  const badRes = await handleRequest(
    new Request('http://localhost:8787/api/seeker/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        publicKey: pubBase58,
        message,
        signature: Buffer.from(badSig).toString('base64'),
      }),
    }),
    // Point RPC to invalid local port so offline unit test finishes instantaneously after signature check
    { SOLANA_MAINNET_RPC: 'http://127.0.0.1:1' },
  )
  assert.equal(badRes.status, 401, 'Tampered Ed25519 signature must return 401')

  const goodRes = await handleRequest(
    new Request('http://localhost:8787/api/seeker/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicKey: pubBase58, message, signature: sigBase64 }),
    }),
    { SOLANA_MAINNET_RPC: 'http://127.0.0.1:1' },
  )
  assert.equal(goodRes.status, 200)
  const goodBody = await goodRes.json()
  assert.equal(goodBody.signatureVerified, true)
  console.log(`   PASS: Ed25519 cryptographic proof accepted valid signature & rejected tampered signature (401).`)
}

async function runLiveNetworkChecks() {
  console.log('4) Testing LIVE CoinGecko Onchain Radar, Token X-Ray + Trade Forensics, Fiat Rates, Wallet X-Ray & Jupiter Quote...')
  const radarRes = await handleRequest(new Request('http://localhost:8787/api/coingecko/radar'), process.env)
  assert.equal(radarRes.status, 200)
  const radar = await radarRes.json()
  assert.equal(radar.ok, true)
  assert.equal(radar.trendingPools.length > 0, true, 'Expected live Solana trending pools')
  console.log(
    `   PASS: /radar returned ${radar.trendingPools.length} trending pools & SOL=$${radar.benchmarks?.solana?.usd}`,
  )

  const jupMint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
  const xrayRes = await handleRequest(
    new Request(`http://localhost:8787/api/coingecko/token/${jupMint}?timeframe=hour`),
    process.env,
  )
  assert.equal(xrayRes.status, 200, `Expected 200 from /token/JUP, got ${xrayRes.status}`)
  const xray = await xrayRes.json()
  assert.equal(xray.token.symbol.toUpperCase(), 'JUP')
  assert.equal(xray.token.priceUsd > 0, true)
  assert.equal(xray.token.reserveUsd > 0, true)
  assert.equal(
    xray.token.ohlcv.length > 0,
    true,
    `Expected live OHLCV candles (primaryPool=${xray.token.primaryPoolAddress}, topPools=${xray.token.topPools?.length})`,
  )
  assert.equal(Boolean(xray.token.tradeForensics), true, 'Expected live DEX trade forensics')
  console.log(
    `   PASS: /token/JUP price=$${xray.token.priceUsd}, reserve=$${Math.round(xray.token.reserveUsd).toLocaleString()}, candles=${xray.token.ohlcv.length}, sampledTrades=${xray.token.tradeForensics.sampledTrades} (${xray.token.tradeForensics.uniqueTraders} unique wallets)`,
  )

  const ratesRes = await handleRequest(new Request('http://localhost:8787/api/coingecko/rates'), process.env)
  assert.equal(ratesRes.status, 200)
  const rates = await ratesRes.json()
  assert.equal(rates.fiatRates?.solana?.thb > 0, true, 'Expected live SOL/THB rate')
  console.log(`   PASS: /rates SOL/THB=฿${rates.fiatRates.solana.thb}, SOL/USD=$${rates.fiatRates.solana.usd}`)

  const sampleWallet = 'GitYucwpNcg6Dx1Y15UQ9TQn8LZMX1uuqQNn8rXxEWNC'
  const walletRes = await handleRequest(
    new Request('http://localhost:8787/api/wallet/xray', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicKey: sampleWallet }),
    }),
    process.env,
  )
  assert.equal(walletRes.status, 200)
  const wBody = await walletRes.json()
  assert.equal(wBody.ok, true)
  console.log(
    `   PASS: /wallet/xray valued ${sampleWallet.slice(0, 8)}.. at $${wBody.wallet.totalUsd.toFixed(2)} (SOL=${wBody.wallet.solBalance.toFixed(3)}, SPL holdings=${wBody.wallet.holdingsCount}, hygiene=${wBody.wallet.hygieneScore}/100)`,
  )

  const jupQuoteRes = await fetch(
    `https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=${jupMint}&amount=100000000&slippageBps=100`,
  )
  assert.equal(jupQuoteRes.status, 200)
  const jupQuote = await jupQuoteRes.json()
  assert.equal(Number(jupQuote.outAmount) > 0, true)
  console.log(
    `   PASS: Live Jupiter v1 Router quoted 0.1 SOL -> ${(Number(jupQuote.outAmount) / 1e6).toFixed(3)} JUP`,
  )
}

const isLive = process.argv.includes('--live')
await runOfflineAndCryptoAudit()
if (isLive) {
  await runLiveNetworkChecks()
}
console.log('\nALL SEEKERLENS PRODUCTION VERIFICATION CHECKS PASSED!')
