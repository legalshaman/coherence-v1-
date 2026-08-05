/**
 * Shared lay-person spelling normalisations (mirrors src/data/layNormalisations.json).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const RULES_PATH = path.resolve(__dirname, '../../src/data/layNormalisations.json')

let cached = null

function loadRules() {
  if (cached) return cached
  cached = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8'))
  return cached
}

export function normaliseLayText(text) {
  let out = String(text || '')
  const { replacements } = loadRules()
  for (const [pattern, replacement] of replacements) {
    if (pattern.includes('deort')) {
      out = out.replace(/\bdeortation\b/gi, 'deportation')
      out = out.replace(/\bdeort(?:ed)?\b/gi, 'deported')
      continue
    }
    out = out.replace(new RegExp(pattern, 'gi'), replacement)
  }
  out = out.replace(/\bilr\b/gi, 'ILR')
  return out
}
