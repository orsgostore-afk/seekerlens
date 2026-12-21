import { Buffer } from 'node:buffer'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleRequest } from './worker.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Load optional local .env file from backend-proxy/.env or repo root .env
function loadLocalEnv() {
  const candidates = [
    path.resolve(__dirname, '..', '.env'),
    path.resolve(__dirname, '..', '..', '.env'),
  ]
  for (const envPath of candidates) {
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq === -1) continue
        const k = trimmed.slice(0, eq).trim()
        const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')
        if (!process.env[k]) {
          process.env[k] = v
        }
      }
    }
  }
}

loadLocalEnv()

const PORT = Number(process.env.PORT || 8787)

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`
    const fullUrl = `http://${host}${req.url || '/'}`

    const chunks = []
    for await (const chunk of req) {
      chunks.push(chunk)
    }
    const bodyBuf = Buffer.concat(chunks)

    const webReq = new Request(fullUrl, {
      method: req.method || 'GET',
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : bodyBuf,
    })

    const webRes = await handleRequest(webReq, process.env)
    res.statusCode = webRes.status
    webRes.headers.forEach((value, key) => {
      res.setHeader(key, value)
    })
    const resBuf = Buffer.from(await webRes.arrayBuffer())
    res.end(resBuf)
  } catch (err) {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: false, error: err?.message || 'Internal server error' }))
  }
})

server.listen(PORT, '0.0.0.0', () => {
  const hasKey = Boolean(
    process.env.COINGECKO_API_KEY ||
      process.env.COINGECKO_DEMO_API_KEY ||
      process.env.COINGECKO_PRO_API_KEY,
  )
  console.log(
    `[SeekerLens Proxy] Listening on http://0.0.0.0:${PORT} (CoinGecko API key configured: ${hasKey})`,
  )
})
