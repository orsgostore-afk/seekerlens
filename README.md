# SeekerLens — Pocket Token Forensics & Multi-Asset Solana Pay POS for Solana Seeker

> **Try It Live & Install on Android / Solana Seeker:**
> - **Live Interactive Web Preview:** https://orsgostore-afk.github.io/seekerlens/
> - **Latest Standalone Android Release APK (`SeekerLens-release.apk`):** https://github.com/orsgostore-afk/seekerlens/releases/latest
> - **Direct `v1.0.1` APK Download:** https://github.com/orsgostore-afk/seekerlens/releases/download/v1.0.1/SeekerLens-release.apk

**SeekerLens** turns any Solana Seeker or Android device into a native **camera QR risk scanner, forensic DEX orderflow analyzer, in-app Jupiter swap terminal, and multi-fiat Solana Pay point-of-sale**.

![SeekerLens Live Token X-Ray](./docs/screenshots/token-xray.png)

Point your camera at any Solana token QR code, DEX link, wallet QR, or merchant payment request in the physical world to inspect live **CoinGecko Onchain DEX liquidity, wash-trade / sell-pressure forensics, and Solana SPL mint authorities** *before* your wallet ever signs.

---

## System Architecture

```mermaid
flowchart LR
  subgraph Phone["Solana Seeker / Android APK (Expo + MWA)"]
    Cam["Native Camera QR + Haptics"]
    XRay["Token X-Ray + In-App Swap"]
    POS["Multi-Fiat Solana Pay POS"]
    ID["Seeker ID (SGT + Wallet Hygiene)"]
    MWA["Mobile Wallet Adapter (Seed Vault / Fake Wallet / Phantom)"]
  end

  subgraph Edge["Zero-Key Edge Proxy (Cloudflare Worker / Node)"]
    SWR["Stale-While-Revalidate Cache"]
    Verify["WebCrypto Ed25519 + Token-2022 SGT Verifier"]
  end

  CG["CoinGecko Onchain & Market API v3"]
  RPC["Solana Mainnet & Devnet RPC"]
  JUP["Jupiter v1 Swap Router"]

  Cam --> XRay
  Cam --> POS
  XRay <--> SWR
  POS <--> SWR
  ID <--> Verify
  SWR <--> CG
  Verify <--> RPC
  XRay <--> RPC
  XRay <--> JUP
  XRay --> MWA
  POS --> MWA
  ID --> MWA
```

---

## Key Capabilities

1. **Camera QR X-Ray & Tactile Risk Verdicts (`app/(tabs)/scan`, `app/token/[mint].tsx`)**
   - Native `expo-camera` QR scanning for raw SPL mints, DEX URLs (Solscan / DexScreener / GeckoTerminal), Solana wallet QRs, and `solana:` payment URIs — plus **1-tap presets** for instant Android Emulator testing without a physical camera.
   - Distinct tactile `expo-haptics` patterns (`SAFE` vs `CAUTION` vs `HIGH_RISK`) so users feel dangerous tokens immediately.
   - Cross-verifies CoinGecko's `gt_score` and total DEX liquidity reserves against **live Solana RPC `getParsedAccountInfo`** checks on `mintAuthority` and `freezeAuthority` (supporting both classic SPL Token and Token-2022).
   - **Smart Wallet-QR Pivot**: Automatically detects when a scanned QR is a personal Solana wallet rather than a token mint and pivots into full **Wallet Portfolio & Rug-Hygiene X-Ray**.

2. **Forensic DEX Trade Tape & In-App Native MWA Swaps (`app/token/[mint].tsx`)**
   - Analyzes up to 60 recent on-chain pool swaps from CoinGecko to compute real-time **Buy vs. Sell volume pressure**, **whale dump counts**, and **unique trader diversity** (flagging wash-trading pools where dozens of swaps originate from a handful of wallets).
   - Quotes real-time **Jupiter v1 Router** swap paths (`SOL -> Scanned Token`) and signs natively through **Mobile Wallet Adapter** (live Jupiter `VersionedTransaction` execution on Mainnet, or auto-funded Devnet swap simulation receipts on Devnet).
   - Anchors immutable **SPL Memo v2 Safety Audit Receipts** (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) on Solana.

3. **Multi-Fiat, Multi-Asset Solana Pay POS (`app/(tabs)/pay/index.tsx`)**
   - Merchants price bills in **6 local currencies** (`THB ฿`, `USD $`, `EUR €`, `SGD S$`, `JPY ¥`, `VND ₫`) and settle in **SOL**, **USDC**, or **`$SKR`** with live DEX pool liquidity clearance.
   - Generates spec-compliant Solana Pay QR codes (`solana:<recipient>?amount=...&spl-token=...&reference=...`) and polls the read-only `reference` key on-chain for automatic **`PAID ✓`** confirmation.
   - Customers settle both native SOL and SPL / Token-2022 requests via Mobile Wallet Adapter (`@solana/spl-token` `TransferChecked` + idempotent ATA creation).

4. **Cryptographic Seeker Genesis Token (SGT) & Wallet Hygiene Vault (`app/(tabs)/settings/index.tsx`)**
   - Implements Solana Mobile's recommended two-pronged server-side verification: prompts an Ed25519 challenge signature via MWA `signMessages`, verifies the signature with WebCrypto `Ed25519` on the backend proxy, and inspects Mainnet Token-2022 holdings against the official **Seeker Genesis Token authority (`GT2zuHVaZQYZSyQMgJPLzvkmyztfyXg2NJunqFp4p3A4`)** and **`$SKR` mint (`SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3`)**.
   - Batch-prices up to 25 SPL & Token-2022 holdings in a single CoinGecko multi-token query to compute a **Wallet Hygiene Score (0–100)**.
   - **Auto Devnet Gas Guard**: Automatically airdrops `0.5 Devnet SOL` when testing with a fresh `0 SOL` Fake Wallet so transactions never fail on empty gas.

---

## How CoinGecko API Is Used

All CoinGecko requests flow exclusively through `backend-proxy/src/worker.mjs` with **Stale-While-Revalidate caching** so **zero API key bytes ever ship inside the Android APK** (enforced on every commit by `scripts/verify-production.mjs`).

| Feature | CoinGecko v3 Endpoint | Purpose |
| :--- | :--- | :--- |
| Solana DEX Radar | `/onchain/networks/solana/trending_pools` & `/new_pools` | Live trending pools & newly deployed pools with thin-liquidity flags |
| Token Market Depth | `/onchain/networks/solana/tokens/{address}?include=top_pools` | Real-time USD price, total reserve liquidity, FDV, 24h volume, top DEX pools |
| Security & GT Score | `/onchain/networks/solana/tokens/{address}/info` | `gt_score` (0–100), holder counts, authority & honeypot flags |
| Interactive Charts | `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | Touch-scrubbable native SVG OHLCV charts (`15M`, `1H`, `1D`) |
| Forensic Trade Tape | `/onchain/networks/solana/pools/{pool}/trades` | Buy/sell volume ratio, whale sell alerts, wash-trade wallet diversity check |
| Multi-Fiat POS | `/simple/price?ids=solana,usd-coin,...&vs_currencies=usd,thb,eur,sgd,jpy,vnd` | Real-time local fiat conversion for physical merchant checkout |
| Wallet Hygiene X-Ray | `/onchain/networks/solana/tokens/multi/{csv_addresses}` | Single-request batch valuation & liquidity check across 25 wallet tokens |

Every screen displaying market data renders the official **`CoinGeckoAttribution`** badge (`Data provided by CoinGecko ↗`, `>= 12px` high-contrast legible font linking directly to CoinGecko).

---

## How Solana Mobile Is Used

- Scaffolded from the official **`npx solana-mobile@latest create --template expo-web3js-wallet`** template using `@wallet-ui/react-native-web3js`, `@solana/web3.js`, and `@solana/spl-token`.
- Custom Expo Config Plugin (`plugins/with-solana-mwa-queries.js`) injects Android 11+ `<queries>` intent visibility for `solana-wallet://` so Seed Vault Wallet, Fake Wallet, Phantom, Solflare, and Backpack connect reliably on Android 11–16.
- Includes `dapp-store/config.yaml` ready for Solana Mobile dApp Store submission.

---

## Quickstart & Reproducible Setup

### 1. Install Dependencies & Verify Security Suite
```bash
cp .env.example .env
npm install
npm run verify
```

### 2. Run the Zero-Key Edge Proxy (Local or Cloudflare Workers)
```bash
# Option A: Run locally on port 8787 (Android Emulator reaches it at http://10.0.2.2:8787)
# Optional: export COINGECKO_API_KEY="your_demo_key" in backend-proxy/.env for higher rate limits
node backend-proxy/src/node-server.mjs

# Option B: Deploy globally to Cloudflare Workers (free HTTPS endpoint)
cd backend-proxy
npx wrangler deploy
npx wrangler secret put COINGECKO_API_KEY
```

### 3. Build & Run the Native Android App
```bash
# Build locally onto a connected Android phone / Seeker / Emulator with Fake Wallet:
npm run android

# Or compile a standalone Release APK via GitHub Actions:
# Push to GitHub -> Actions -> "Build & Release SeekerLens Android APK" (outputs SeekerLens-release.apk)
```
