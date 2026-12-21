import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const NODE_MODULES = path.resolve(__dirname, '..', 'node_modules')

/**
 * AGP 9.0 / Gradle 9.4+ removed getDefaultProguardFile('proguard-android.txt').
 * Patches legacy native modules (e.g. react-native-snackbar) to use 'proguard-android-optimize.txt'
 * automatically after every `npm install` / `npm ci`.
 */
const targets = [
  path.join(NODE_MODULES, 'react-native-snackbar', 'android', 'build.gradle'),
]

for (const file of targets) {
  if (!fs.existsSync(file)) continue
  const original = fs.readFileSync(file, 'utf8')
  const updated = original.replace(
    /getDefaultProguardFile\(['"]proguard-android\.txt['"]\)/g,
    "getDefaultProguardFile('proguard-android-optimize.txt')",
  )
  if (updated !== original) {
    fs.writeFileSync(file, updated, 'utf8')
    console.log(`[fix-android-agp9] Patched ${path.relative(NODE_MODULES, file)} for AGP 9+`)
  }
}
