import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID as SPL_TOKEN_2022_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import { toUint8Array } from 'js-base64'
import { SPL_MEMO_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@/constants/seeker-tokens'
import { OnChainMintAudit } from '@/services/coingecko-service'

const MAINNET_READ_RPC = 'https://api.mainnet-beta.solana.com'
const WSOL_MINT = 'So11111111111111111111111111111111111111112'
const JUPITER_LITE_API = 'https://lite-api.jup.ag/swap/v1'

/**
 * Automatically tops up a fresh Devnet wallet (e.g., Fake Wallet during testing/judging)
 * when balance is below 0.002 SOL so MWA transaction signing never fails on 0 lamports.
 */
export async function ensureDevnetGasIfNeeded(
  payer: PublicKey,
  connection: Connection,
  minSol = 0.002,
): Promise<boolean> {
  const isDevnet = connection.rpcEndpoint.toLowerCase().includes('devnet')
  if (!isDevnet) return false

  const lamports = await connection.getBalance(payer)
  if (lamports >= minSol * LAMPORTS_PER_SOL) {
    return false
  }

  const sig = await connection.requestAirdrop(payer, Math.round(0.5 * LAMPORTS_PER_SOL))
  const latest = await connection.getLatestBlockhash()
  await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed')
  return true
}

/**
 * Inspects real SPL Token / Token-2022 mint authorities directly on Solana Mainnet RPC
 * and detects if a scanned Base58 address is actually a System Wallet rather than a Token Mint.
 */
export async function fetchOnChainMintAudit(mintAddress: string): Promise<OnChainMintAudit | null> {
  try {
    const pubkey = new PublicKey(mintAddress)
    const mainnetConn = new Connection(MAINNET_READ_RPC, 'confirmed')
    const accountInfo = await mainnetConn.getParsedAccountInfo(pubkey)
    const val = accountInfo?.value
    if (!val) {
      return {
        exists: false,
        isWalletAccount: true,
        program: 'system-wallet',
        decimals: null,
        mintAuthority: null,
        freezeAuthority: null,
        uiSupply: null,
      }
    }

    const ownerStr = val.owner.toBase58()
    if (ownerStr === SystemProgram.programId.toBase58()) {
      return {
        exists: true,
        isWalletAccount: true,
        program: 'system-wallet',
        decimals: null,
        mintAuthority: null,
        freezeAuthority: null,
        uiSupply: null,
      }
    }

    const program: OnChainMintAudit['program'] =
      ownerStr === TOKEN_2022_PROGRAM_ID
        ? 'token-2022'
        : ownerStr === TOKEN_PROGRAM_ID.toBase58()
          ? 'spl-token'
          : 'other'

    const parsedData = val.data as {
      parsed?: {
        type?: string
        info?: {
          decimals?: number
          mintAuthority?: string | null
          freezeAuthority?: string | null
          supply?: string
        }
      }
    }

    const info = parsedData?.parsed?.info
    const decimals = typeof info?.decimals === 'number' ? info.decimals : null
    const rawSupply = info?.supply ? Number(info.supply) : null
    const uiSupply =
      rawSupply != null && decimals != null ? rawSupply / Math.pow(10, decimals) : null

    return {
      exists: true,
      isWalletAccount: false,
      program,
      decimals,
      mintAuthority: info?.mintAuthority || null,
      freezeAuthority: info?.freezeAuthority || null,
      uiSupply,
    }
  } catch {
    return null
  }
}

/**
 * Anchors a cryptographic SeekerLens safety audit receipt on-chain via SPL Memo v2.
 */
export async function buildSafetyAuditMemoTx({
  payer,
  tokenSymbol,
  mintAddress,
  safetyScore,
  priceUsd,
  reserveUsd,
  connection,
}: {
  payer: PublicKey
  tokenSymbol: string
  mintAddress: string
  safetyScore: number
  priceUsd: number
  reserveUsd: number
  connection: Connection
}): Promise<{
  transaction: VersionedTransaction
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
  memoPayload: string
  airdroppedGas: boolean
}> {
  const airdroppedGas = await ensureDevnetGasIfNeeded(payer, connection)

  const memoPayload = [
    'SEEKERLENS:AUDIT:v1',
    `sym=${tokenSymbol.slice(0, 10)}`,
    `mint=${mintAddress.slice(0, 8)}..${mintAddress.slice(-6)}`,
    `score=${safetyScore}/100`,
    `usd=${priceUsd.toPrecision(4)}`,
    `liq=${Math.round(reserveUsd)}`,
    `ts=${Math.floor(Date.now() / 1000)}`,
  ].join('|')

  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await connection.getLatestBlockhashAndContext()

  const memoIx = new TransactionInstruction({
    keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
    programId: new PublicKey(SPL_MEMO_PROGRAM_ID),
    data: Buffer.from(memoPayload, 'utf8'),
  })

  const messageLegacy = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: latestBlockhash.blockhash,
    instructions: [memoIx],
  }).compileToLegacyMessage()

  return {
    transaction: new VersionedTransaction(messageLegacy),
    latestBlockhash,
    minContextSlot,
    memoPayload,
    airdroppedGas,
  }
}

/**
 * Settles a Solana Pay request in EITHER native SOL or ANY SPL / Token-2022 asset (USDC, $SKR, etc.)
 * with full Solana Pay `reference` account tracking and an on-chain Memo receipt.
 */
export async function buildSolanaPaySettlementTx({
  payer,
  recipient,
  amount,
  splTokenMint,
  fiatSummary,
  memoText,
  reference,
  connection,
}: {
  payer: PublicKey
  recipient: PublicKey
  amount: number
  splTokenMint?: PublicKey
  fiatSummary: string
  memoText?: string
  reference?: PublicKey
  connection: Connection
}): Promise<{
  transaction: VersionedTransaction
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
  airdroppedGas: boolean
}> {
  const airdroppedGas = await ensureDevnetGasIfNeeded(
    payer,
    connection,
    splTokenMint ? 0.004 : Math.max(0.003, amount + 0.001),
  )

  const receiptMemo = [
    'SEEKERLENS:PAY:v1',
    `fiat=${fiatSummary}`,
    splTokenMint ? `mint=${splTokenMint.toBase58().slice(0, 8)}` : 'asset=SOL',
    memoText ? `note=${memoText.slice(0, 44)}` : null,
    `ts=${Math.floor(Date.now() / 1000)}`,
  ]
    .filter(Boolean)
    .join('|')

  const instructions: TransactionInstruction[] = []

  if (!splTokenMint) {
    const lamports = Math.max(5_000, Math.round(amount * LAMPORTS_PER_SOL))
    const transferIx = SystemProgram.transfer({
      fromPubkey: payer,
      toPubkey: recipient,
      lamports,
    })
    if (reference) {
      transferIx.keys.push({ pubkey: reference, isSigner: false, isWritable: false })
    }
    instructions.push(transferIx)
  } else {
    // Inspect mint on active cluster to detect decimals & SPL Token vs Token-2022 program
    const mintInfo = await connection.getParsedAccountInfo(splTokenMint)
    if (!mintInfo?.value) {
      throw new Error(
        `SPL Mint ${splTokenMint.toBase58().slice(0, 8)}.. does not exist on the active cluster (${connection.rpcEndpoint.includes('devnet') ? 'Devnet — switch to Mainnet for mainnet USDC/$SKR' : 'Mainnet'})`,
      )
    }
    const tokenProgramId =
      mintInfo.value.owner.toBase58() === SPL_TOKEN_2022_ID.toBase58()
        ? SPL_TOKEN_2022_ID
        : TOKEN_PROGRAM_ID
    const parsed = mintInfo.value.data as { parsed?: { info?: { decimals?: number } } }
    const decimals = parsed?.parsed?.info?.decimals ?? 6
    const rawAmount = BigInt(Math.max(1, Math.round(amount * Math.pow(10, decimals))))

    const senderAta = getAssociatedTokenAddressSync(splTokenMint, payer, false, tokenProgramId)
    const recipientAta = getAssociatedTokenAddressSync(
      splTokenMint,
      recipient,
      true,
      tokenProgramId,
    )

    instructions.push(
      createAssociatedTokenAccountIdempotentInstruction(
        payer,
        recipientAta,
        recipient,
        splTokenMint,
        tokenProgramId,
      ),
    )

    const splTransferIx = createTransferCheckedInstruction(
      senderAta,
      splTokenMint,
      recipientAta,
      payer,
      rawAmount,
      decimals,
      [],
      tokenProgramId,
    )
    if (reference) {
      splTransferIx.keys.push({ pubkey: reference, isSigner: false, isWritable: false })
    }
    instructions.push(splTransferIx)
  }

  instructions.push(
    new TransactionInstruction({
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      programId: new PublicKey(SPL_MEMO_PROGRAM_ID),
      data: Buffer.from(receiptMemo, 'utf8'),
    }),
  )

  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await connection.getLatestBlockhashAndContext()

  const messageLegacy = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: latestBlockhash.blockhash,
    instructions,
  }).compileToLegacyMessage()

  return {
    transaction: new VersionedTransaction(messageLegacy),
    latestBlockhash,
    minContextSlot,
    airdroppedGas,
  }
}

export interface JupiterQuoteSummary {
  inputMint: string
  outputMint: string
  inAmountLamports: string
  inAmountSol: number
  outAmountRaw: string
  outAmountUi: number
  priceImpactPct: number
  slippageBps: number
  routeLabels: string[]
  rawQuote: Record<string, unknown>
}

/**
 * Fetches a real live Jupiter v1 swap quote (SOL -> target SPL token) for in-app swap preview & execution.
 */
export async function fetchJupiterSwapQuote({
  outputMint,
  outputDecimals,
  solAmount,
  slippageBps = 100,
}: {
  outputMint: string
  outputDecimals: number
  solAmount: number
  slippageBps?: number
}): Promise<JupiterQuoteSummary> {
  if (outputMint === WSOL_MINT) {
    throw new Error('Input and output token are both SOL')
  }
  const lamports = Math.max(10_000, Math.round(solAmount * LAMPORTS_PER_SOL))
  const qs = new URLSearchParams({
    inputMint: WSOL_MINT,
    outputMint,
    amount: String(lamports),
    slippageBps: String(slippageBps),
  })
  const res = await fetch(`${JUPITER_LITE_API}/quote?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.outAmount) {
    throw new Error(body?.error || `Jupiter quote unavailable (${res.status})`)
  }

  const routePlan = Array.isArray(body.routePlan) ? body.routePlan : []
  const routeLabels = routePlan
    .map((hop: { swapInfo?: { label?: string } }) => hop?.swapInfo?.label)
    .filter(Boolean) as string[]

  const outUi = Number(body.outAmount) / Math.pow(10, outputDecimals || 6)
  return {
    inputMint: WSOL_MINT,
    outputMint,
    inAmountLamports: String(lamports),
    inAmountSol: solAmount,
    outAmountRaw: String(body.outAmount),
    outAmountUi: outUi,
    priceImpactPct: Number(body.priceImpactPct || 0) * 100,
    slippageBps,
    routeLabels: routeLabels.length > 0 ? routeLabels : ['Jupiter Aggregator'],
    rawQuote: body,
  }
}

/**
 * Builds a real Mainnet Jupiter VersionedTransaction for MWA signing, OR when connected
 * to Devnet, builds an on-chain verified Devnet Swap Simulation Memo using the live Jupiter quote.
 */
export async function buildInAppSwapTx({
  payer,
  tokenSymbol,
  quote,
  connection,
}: {
  payer: PublicKey
  tokenSymbol: string
  quote: JupiterQuoteSummary
  connection: Connection
}): Promise<{
  transaction: VersionedTransaction
  latestBlockhash: { blockhash: string; lastValidBlockHeight: number }
  minContextSlot: number
  mode: 'MAINNET_JUPITER' | 'DEVNET_SIMULATION'
  airdroppedGas: boolean
}> {
  const isDevnet = connection.rpcEndpoint.toLowerCase().includes('devnet')

  if (!isDevnet) {
    const swapRes = await fetch(`${JUPITER_LITE_API}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        quoteResponse: quote.rawQuote,
        userPublicKey: payer.toBase58(),
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
      }),
    })
    const swapBody = await swapRes.json().catch(() => null)
    if (!swapRes.ok || !swapBody?.swapTransaction) {
      throw new Error(swapBody?.error || `Jupiter swap builder HTTP ${swapRes.status}`)
    }
    const txBytes = toUint8Array(swapBody.swapTransaction)
    const transaction = VersionedTransaction.deserialize(txBytes)
    const {
      context: { slot: minContextSlot },
      value: latestBlockhash,
    } = await connection.getLatestBlockhashAndContext()

    return {
      transaction,
      latestBlockhash,
      minContextSlot,
      mode: 'MAINNET_JUPITER',
      airdroppedGas: false,
    }
  }

  // Devnet mode: auto-fund gas if empty and record verified Jupiter-quoted swap simulation on-chain
  const airdroppedGas = await ensureDevnetGasIfNeeded(payer, connection)
  const simMemo = [
    'SEEKERLENS:JUP_SWAP_SIM:v1',
    `in=${quote.inAmountSol}SOL`,
    `out=${quote.outAmountUi.toPrecision(5)}_${tokenSymbol.slice(0, 10)}`,
    `route=${quote.routeLabels.slice(0, 3).join('>').slice(0, 36)}`,
    `ts=${Math.floor(Date.now() / 1000)}`,
  ].join('|')

  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await connection.getLatestBlockhashAndContext()

  const memoIx = new TransactionInstruction({
    keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
    programId: new PublicKey(SPL_MEMO_PROGRAM_ID),
    data: Buffer.from(simMemo, 'utf8'),
  })

  const msg = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: latestBlockhash.blockhash,
    instructions: [memoIx],
  }).compileToLegacyMessage()

  return {
    transaction: new VersionedTransaction(msg),
    latestBlockhash,
    minContextSlot,
    mode: 'DEVNET_SIMULATION',
    airdroppedGas,
  }
}
