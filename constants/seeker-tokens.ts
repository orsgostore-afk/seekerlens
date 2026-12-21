export const SEEKER_SGT_AUTHORITY = 'GT2zuHVaZQYZSyQMgJPLzvkmyztfyXg2NJunqFp4p3A4'
export const SEEKER_SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
export const SPL_MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

// Demo Devnet Merchant Vault (deterministic valid Ed25519 pubkey for 1-tap POS testing)
export const DEMO_MERCHANT_ADDRESS = 'GsbwXfJraMomNxBcjYLcG3mxkBUiyWXAB32fGbSQQRre'

export interface QuickScanPreset {
  label: string
  subtitle: string
  badge: string
  payload: string
  kind: 'token' | 'solana-pay'
}

export const QUICK_SCAN_PRESETS: QuickScanPreset[] = [
  {
    label: 'Seeker ($SKR)',
    subtitle: 'Official Solana Mobile ecosystem token',
    badge: 'SEEKER',
    payload: SEEKER_SKR_MINT,
    kind: 'token',
  },
  {
    label: 'Jupiter (JUP)',
    subtitle: 'Deep DEX liquidity benchmark',
    badge: 'DEFI',
    payload: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    kind: 'token',
  },
  {
    label: 'Bonk (BONK)',
    subtitle: 'Community token X-Ray scan',
    badge: 'MEME',
    payload: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    kind: 'token',
  },
  {
    label: 'USD Coin (USDC)',
    subtitle: 'Active issuer mint/freeze authority check',
    badge: 'STABLE',
    payload: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    kind: 'token',
  },
  {
    label: 'dogwifhat (WIF)',
    subtitle: 'Holder concentration & pool depth check',
    badge: 'LONG-TAIL',
    payload: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    kind: 'token',
  },
  {
    label: 'Cafe Solana Pay QR',
    subtitle: 'Scan merchant payment QR (0.005 SOL)',
    badge: 'PAY QR',
    payload: `solana:${DEMO_MERCHANT_ADDRESS}?amount=0.005&label=Seeker%20Coffee%20Bar&message=Cold%20Brew%20Order%20%2342&memo=SEEKERLENS-CAFE-42`,
    kind: 'solana-pay',
  },
]

export type SupportedFiat = 'usd' | 'thb' | 'eur' | 'sgd' | 'jpy' | 'vnd'

export interface FiatOption {
  code: SupportedFiat
  symbol: string
  label: string
  sampleAmount: string
}

export const SUPPORTED_FIATS: FiatOption[] = [
  { code: 'usd', symbol: '$', label: 'USD', sampleAmount: '5.00' },
  { code: 'thb', symbol: '฿', label: 'THB', sampleAmount: '150' },
  { code: 'eur', symbol: '€', label: 'EUR', sampleAmount: '4.50' },
  { code: 'sgd', symbol: 'S$', label: 'SGD', sampleAmount: '6.80' },
  { code: 'jpy', symbol: '¥', label: 'JPY', sampleAmount: '750' },
  { code: 'vnd', symbol: '₫', label: 'VND', sampleAmount: '125000' },
]
