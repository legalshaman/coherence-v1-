/**
 * OpenRouter client for compile-time wiki enrichment (Node scripts).
 * Reads OPENROUTER_API_KEY / OPENROUTER_MODEL from .env in project root.
 */
import fs from 'node:fs'
import path from 'node:path'
import { COHERENCE_ROOT } from './knowledge-fs.mjs'

function loadEnvFile() {
  const envPath = path.join(COHERENCE_ROOT, '.env')
  const out = {}
  if (!fs.existsSync(envPath)) return out
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (!m) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    out[m[1]] = v
  }
  return out
}

const envFile = loadEnvFile()

export function openRouterConfig() {
  return {
    apiKey: process.env.OPENROUTER_API_KEY || envFile.OPENROUTER_API_KEY || '',
    model: process.env.OPENROUTER_MODEL || envFile.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
    siteUrl: process.env.OPENROUTER_SITE_URL || envFile.OPENROUTER_SITE_URL || 'http://localhost:5173',
    siteName:
      process.env.OPENROUTER_SITE_NAME || envFile.OPENROUTER_SITE_NAME || 'Legal Shaman Coherence Intake',
  }
}

/**
 * @param {{ system: string; user: string; temperature?: number }} opts
 * @returns {Promise<string | null>}
 */
export async function chatText({ system, user, temperature = 0.2 }) {
  const { apiKey, model, siteUrl, siteName } = openRouterConfig()
  if (!apiKey) return null

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': siteUrl,
        'X-Title': siteName,
      },
      body: JSON.stringify({
        model,
        temperature,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    })

    const data = await res.json()
    if (!res.ok) {
      console.warn('OpenRouter:', data.error?.message || res.statusText)
      return null
    }
    return data.choices?.[0]?.message?.content ?? null
  } catch (err) {
    console.warn('OpenRouter error:', err.message)
    return null
  }
}

/**
 * @param {{ system: string; user: string; temperature?: number }} opts
 * @returns {Promise<string | null>}
 */
export async function chatJson({ system, user, temperature = 0.25 }) {
  const { apiKey, model, siteUrl, siteName } = openRouterConfig()
  if (!apiKey) return null

  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': siteUrl,
        'X-Title': siteName,
      },
      body: JSON.stringify({
        model,
        temperature,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    })

    const data = await res.json()
    if (!res.ok) {
      console.warn('OpenRouter:', data.error?.message || res.statusText)
      return null
    }
    return data.choices?.[0]?.message?.content ?? null
  } catch (err) {
    console.warn('OpenRouter error:', err.message)
    return null
  }
}
