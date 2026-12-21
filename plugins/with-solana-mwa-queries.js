const { withAndroidManifest } = require('expo/config-plugins')

/**
 * Ensures Android 11+ (API 30+) package visibility allows Mobile Wallet Adapter (`solana-wallet://`)
 * discovery across Seed Vault Wallet, Fake Wallet, Phantom, Solflare, and Backpack, and allows local
 * emulator proxy testing (`http://10.0.2.2:8787`) alongside HTTPS edge workers.
 */
module.exports = function withSolanaMwaQueries(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest

    // 1. Allow local dev proxy (10.0.2.2) as well as HTTPS workers
    const app = manifest.application?.[0]
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = 'true'
    }

    // 2. Ensure <queries> includes solana-wallet:// intent scheme for MWA discovery
    if (!manifest.queries) {
      manifest.queries = [{}]
    }
    const queriesObj = manifest.queries[0]
    if (!queriesObj.intent) {
      queriesObj.intent = []
    }

    const alreadyHasMwaQuery = queriesObj.intent.some((intent) =>
      intent?.data?.some((d) => d?.$?.['android:scheme'] === 'solana-wallet'),
    )

    if (!alreadyHasMwaQuery) {
      queriesObj.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        category: [{ $: { 'android:name': 'android.intent.category.BROWSABLE' } }],
        data: [{ $: { 'android:scheme': 'solana-wallet' } }],
      })
    }

    return mod
  })
}
