# SeekerLens — Multi-Competition Launch & Monetization Playbook

This guide turns your single flagship **SeekerLens** build into high-probability entries across **3 Solana funding & prize programs**:

1. **Superteam Earn — Build Station: Winter Challenge | Race Updates** (`1,000 USDC` pool across 15 winners, deadline **Jan 19, 2027**, **0% social-view weighting**)
2. **Colosseum Eternal** (Rolling 4-week Solana product sprint for **$25,000 USDC** non-dilutive award + accelerator)
3. **Superteam Agentic Engineering Grants** (`200 USDG` microgrant — ready to submit the day applications unpause)

---

## Step 1: Publish Repo & Compile Your Installable `.apk` in the Cloud (0 GB Local Bloat)

1. Create a new **Public** repository named `seekerlens` on your GitHub account.
2. Push this project:
   ```bash
   cd /Users/nuthichaa/Desktop/reserch/seekerlens
   git add -A
   git commit -m "feat: SeekerLens v1.0 pocket token forensics & multi-asset Solana Pay POS"
   git branch -M main
   git remote add origin https://github.com/orsgostore-afk/seekerlens.git
   git push -u origin main
   ```
3. *(Recommended — Free Global HTTPS Proxy)* Deploy `backend-proxy/` to Cloudflare Workers in 60 seconds:
   ```bash
   cd /Users/nuthichaa/Desktop/reserch/seekerlens/backend-proxy
   npx wrangler login
   npx wrangler deploy
   # Optional: attach a free CoinGecko Demo API key for 30 req/min dedicated quota:
   npx wrangler secret put COINGECKO_API_KEY
   ```
   Copy the printed `https://seekerlens-coingecko-proxy.<your-subdomain>.workers.dev` URL into your GitHub repo's **Settings → Secrets and variables → Actions → Variables → `EXPO_PUBLIC_PROXY_URL`**.
4. Trigger your Release `.apk` build on GitHub:
   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```
   GitHub Actions (`Build & Release SeekerLens Android APK`) automatically verifies TypeScript, ESLint, and Ed25519 crypto checks, compiles `SeekerLens-release.apk`, and publishes it on your **GitHub Releases** page!

---

## Step 2: Win `Build Station: Winter Challenge` ($10,000 Race to Olympia + $1,000 Race Updates = $11,000 Pool)

**Why this wins:** Entering the Winter Challenge qualifies SeekerLens for **BOTH** the **$10,000 USDC Race to Olympia Hackathon** ($7,000 Open Track + $1,000 Developer Tooling + $1,000 Best Integration, closing **Jan 16, 2027**) **AND** the **$1,000 USDC Race Updates Bounty** on Superteam Earn (15 winners, closing **Jan 19, 2027**, **0% social-view weighting** — 30% Evidence of Progress + 30% Useful Learning + 20% Honest Reflection + 10% Clear Communication + 10% Workshop Participation).

1. **Immediate Eligibility Registration (takes 3 minutes):**
   - **Official Product Registration Form:** https://forms.gle/uyWChBzPfz81TL1z5 (from https://vn.superteam.fun/winter-challenge/)
     - *Project Name:* `SeekerLens`
     - *GitHub Repo:* `https://github.com/orsgostore-afk/seekerlens`
     - *Live Demo:* `https://orsgostore-afk.github.io/seekerlens/`
     - *Android Release APK:* `https://github.com/orsgostore-afk/seekerlens/releases/latest`
   - **Online Luma Workshops (join at least 1 for the +10% participation bonus):**
     - **Mon Dec 21, 8:00 PM (GMT+7, Online):** https://luma.com/1zw30qbh (*Build Your First On-Chain Data App with the Solscan API*)
     - **Wed Dec 23, 7:30 PM (GMT+7, Online):** https://luma.com/p97oxv3q (*Build an AI-Powered Token Research Agent*)
     - **Mon Dec 28, 8:00 PM (GMT+7, Online):** https://luma.com/ic5wj70m (*Near-Zero Latency Local RPC with Lantern*)
2. **3 Ready-to-Record 90-Second Progress Episodes** (post on X tagging `@SuperteamVN` `@solana` `#WinterChallenge #RaceUpdates`):

### Episode 1 — Architecture & Zero-Key Mobile Security
- **What to show on screen (90s):** Show `backend-proxy/src/worker.mjs`, run `npm run verify` in terminal passing the zero-API-key leak check & Ed25519 test, and tap **Radar** + **Token X-Ray** on `JUP` and `$SKR`.
- **Subtitle / Voiceover Script:**
  > "Episode 1 of building SeekerLens for the Winter Challenge. Most mobile crypto apps leak API keys inside their APK or rely on surface-level price feeds. Today I built a Stale-While-Revalidate edge proxy and cross-checked CoinGecko's on-chain DEX reserves with direct Solana RPC mint and freeze authority checks. Biggest learning: combining pool trade-tape wallet diversity with on-chain authority checks catches wash-traded tokens before a user ever signs."

### Episode 2 — Solving Mobile Wallet Adapter Friction & Forensic Trade Tape
- **What to show on screen (90s):** Show `plugins/with-solana-mwa-queries.js` (`solana-wallet://` Android 11+ intent visibility), connect MWA on Devnet, trigger the automatic `0.5 Devnet SOL` gas guard, anchor an on-chain **SPL Memo Safety Audit**, and open the live signature on Solana Explorer.
- **Subtitle / Voiceover Script:**
  > "Episode 2 of SeekerLens. Two real bottlenecks hit Android Solana builders: Android 11+ blocks MWA wallet discovery without an explicit `solana-wallet` intent query in AndroidManifest, and fresh test wallets fail signing with zero lamports. I wrote a custom Expo config plugin and an automatic Devnet gas top-up guard, plus in-app Jupiter v1 swap routing and on-chain audit receipts."

### Episode 3 — Real-World Multi-Fiat Solana Pay POS & Seeker SGT Verification
- **What to show on screen (90s):** Open **Pay POS**, price a `฿150 THB` coffee order in SOL or USDC, generate the Solana Pay QR, tap **Test Customer Checkout**, sign via MWA, watch the merchant screen flip automatically to **`PAID ✓`** via Solana Pay `reference` polling, then run **Seeker ID** Ed25519 + Token-2022 SGT verification.
- **Subtitle / Voiceover Script:**
  > "Episode 3 of SeekerLens: shipping multi-fiat Solana Pay POS and cryptographic Seeker Genesis Token verification. Merchants price in THB or USD while customers settle via Mobile Wallet Adapter with automatic on-chain reference confirmation. Next up: publishing to the Solana Mobile dApp Store."

---

## Step 3: Submit to `Colosseum Eternal` ($25,000 USDC Rolling Track)

- **One-line pitch:** *"Native pocket risk radar and multi-fiat Solana Pay POS that X-rays token liquidity, wash-trading, and mint authorities via camera QR before your mobile wallet signs."*
- **Key Differentiators to Highlight:**
  1. Built natively on Solana Mobile Stack (`@wallet-ui/react-native-web3js`, MWA, Token-2022 Seeker Genesis Token cryptographic verification, `dapp-store/config.yaml`).
  2. Dual utility for consumers (*Scan-Before-You-Buy* + *Wallet Hygiene X-Ray*) and physical merchants (*6-fiat Solana Pay POS settling SOL, USDC, and `$SKR`*).
