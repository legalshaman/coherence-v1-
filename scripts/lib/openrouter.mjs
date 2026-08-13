/**
 * OpenRouter client for Coherence agents (Node scripts).
 * Shares budget state with TS via globalThis.__coherenceLlmBudget.
 */
import fs from 'node:fs'
import path from 'node:path'
import { COHERENCE_ROOT } from './knowledge-fs.mjs'

/** @typedef {string} LlmCallReason */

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
const GLOBAL_KEY = '__coherenceLlmBudget'
const COST_IN = 0.00015
const COST_OUT = 0.0006
const HARD_PERMITTED = new Set([
  'matter_resolution',
  'final_synthesis',
  'blocking_ambiguity_replan',
  'evidence_research_exception',
  'blocking_ambiguity_after_retrieval',
  'evidence_replan',
])
const EXCEPTIONAL_REASONS = new Set([
  'blocking_ambiguity_replan',
  'evidence_research_exception',
  'blocking_ambiguity_after_retrieval',
  'evidence_replan',
])

function store() {
  if (!globalThis[GLOBAL_KEY]) globalThis[GLOBAL_KEY] = { active: null }
  return globalThis[GLOBAL_KEY]
}

function estimateTokens(chars) {
  return Math.max(1, Math.ceil(chars / 4))
}

export function openRouterConfig() {
  const apiKey =
    process.env.OPENROUTER_API_KEY ||
    process.env.LLM_API_KEY ||
    envFile.OPENROUTER_API_KEY ||
    envFile.LLM_API_KEY ||
    ''
  return {
    apiKey,
    model:
      process.env.OPENROUTER_MODEL ||
      process.env.LLM_SMALL_MODEL ||
      envFile.OPENROUTER_MODEL ||
      'openai/gpt-4o-mini',
    siteUrl:
      process.env.OPENROUTER_SITE_URL ||
      envFile.OPENROUTER_SITE_URL ||
      'http://localhost:3000',
    siteName:
      process.env.OPENROUTER_SITE_NAME ||
      envFile.OPENROUTER_SITE_NAME ||
      'Legal Shaman Coherence Intake',
  }
}

export function beginLlmBudget(opts = {}) {
  const s = store()
  if (s.active) return s.active
  const normalFromEnv = Number(process.env.COHERENCE_LLM_MAX_CALLS || '2')
  const exceptionalFromEnv = Number(process.env.COHERENCE_LLM_EXCEPTIONAL_MAX || '3')
  const normalMax = opts.normalMax ?? (Number.isFinite(normalFromEnv) ? normalFromEnv : 2)
  const exceptionalMax =
    opts.exceptionalMax ?? (Number.isFinite(exceptionalFromEnv) ? exceptionalFromEnv : 3)
  s.active = {
    requestId: opts.requestId || `llm-${Date.now().toString(36)}`,
    normalMax,
    exceptionalMax,
    maxCalls: opts.maxCalls ?? exceptionalMax,
    hard: opts.hard ?? process.env.COHERENCE_LLM_BUDGET_HARD === '1',
    callsUsed: 0,
    records: [],
  }
  return s.active
}

export function getLlmBudget() {
  return store().active
}

export function endLlmBudget() {
  const s = store()
  const b = s.active
  s.active = null
  return b
}

export function formatLlmTrace(budget) {
  if (!budget) return '[coherence-cost] (no budget)'
  const byPurpose = new Map()
  for (const r of budget.records) {
    byPurpose.set(r.purpose, (byPurpose.get(r.purpose) || 0) + 1)
  }
  const retries = budget.records.filter((r) => r.attempt > 1 || r.retryReason).length
  const totalIn = budget.records.reduce((s, r) => s + (r.estimatedInputTokens || 0), 0)
  const totalOut = budget.records.reduce((s, r) => s + (r.estimatedOutputTokens || 0), 0)
  const total = budget.records.reduce((sum, r) => sum + (r.estimatedCostUsd || 0), 0)
  const overNormal = budget.callsUsed > budget.normalMax
  const overExceptional = budget.callsUsed > budget.exceptionalMax
  const lines = [
    '[coherence-cost]',
    `requestId: ${budget.requestId}`,
    `frontierCalls: ${budget.callsUsed} (normal≤${budget.normalMax}, exceptional≤${budget.exceptionalMax}${budget.hard ? ', hard' : ', soft'})`,
    `frontierTokens: ~${totalIn}+${totalOut}`,
    `frontierCost: ~$${total.toFixed(4)}`,
    `retries: ${retries}`,
    '',
    'By purpose:',
    ...[...byPurpose.entries()].map(([p, n]) => `  ${String(p).padEnd(28)} ${n}`),
    '',
    'Calls:',
  ]
  budget.records.forEach((r, i) => {
    const retryTag = r.attempt > 1 || r.retryReason ? ` [retry:${r.retryReason || r.attempt}]` : ''
    lines.push(
      `${i + 1}. ${r.purpose}  (${r.caller})  ${r.latencyMs}ms  ~${r.estimatedInputTokens}+${r.estimatedOutputTokens} tok  ~$${Number(r.estimatedCostUsd).toFixed(4)}${r.ok ? '' : ' FAIL'}${retryTag}`,
    )
  })
  lines.push('')
  lines.push(`Estimated total: $${total.toFixed(4)}`)
  if (overNormal && !overExceptional) {
    lines.push(`OVER NORMAL BUDGET by ${budget.callsUsed - budget.normalMax} call(s) — exceptional if justified`)
  }
  if (overExceptional) {
    lines.push(`DEFECT: over exceptional budget by ${budget.callsUsed - budget.exceptionalMax} call(s)`)
  }
  return lines.join('\n')
}

/**
 * @param {{ system: string; user: string; temperature?: number; purpose?: string; caller?: string; attempt?: number; retryReason?: string }} opts
 * @returns {Promise<string | null>}
 */
export async function chatJson({
  system,
  user,
  temperature = 0.25,
  purpose = 'legacy_other',
  caller = 'unknown',
  attempt = 1,
  retryReason,
}) {
  const { apiKey, model, siteUrl, siteName } = openRouterConfig()
  if (!apiKey) return null

  const active = store().active
  if (active) {
    const next = active.callsUsed + 1
    const legacy = String(purpose).startsWith('legacy_')
    const exceptional = EXCEPTIONAL_REASONS.has(purpose)
    if (active.hard) {
      if (!HARD_PERMITTED.has(purpose)) {
        console.warn(`[coherence-cost] REJECTED ${purpose} from ${caller}`)
        return null
      }
      if (next > active.exceptionalMax) {
        console.warn(`[coherence-cost] REJECTED ${purpose} — hard exceptional ${next}/${active.exceptionalMax}`)
        return null
      }
      if (next > active.normalMax && !exceptional) {
        console.warn(`[coherence-cost] REJECTED ${purpose} — hard normal ${next}/${active.normalMax}`)
        return null
      }
    } else if (next > active.exceptionalMax || (next > active.normalMax && !exceptional) || legacy) {
      console.warn(
        `[coherence-cost] WARN ${purpose} from ${caller}` +
          (legacy ? ' (legacy — migrate off)' : ` soft over-budget ${next}/${active.exceptionalMax}`),
      )
    }
  } else {
    console.warn(`[coherence-cost] WARN ${purpose} from ${caller} — no active budget`)
  }

  const inputChars = String(system || '').length + String(user || '').length
  const t0 = Date.now()
  let ok = false
  let content = null
  let error = null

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
      error = data.error?.message || res.statusText
      console.warn('OpenRouter:', error)
    } else {
      content = data.choices?.[0]?.message?.content ?? null
      ok = Boolean(content)
    }
  } catch (err) {
    error = err.message
    console.warn('OpenRouter error:', err.message)
  }

  const outputChars = content ? String(content).length : 0
  const estimatedInputTokens = estimateTokens(inputChars)
  const estimatedOutputTokens = estimateTokens(outputChars)
  const estimatedCostUsd =
    (estimatedInputTokens / 1000) * COST_IN + (estimatedOutputTokens / 1000) * COST_OUT

  const record = {
    purpose,
    caller,
    model,
    attempt,
    ok,
    latencyMs: Date.now() - t0,
    inputChars,
    outputChars,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedCostUsd,
    retryReason: retryReason || undefined,
    error: error || undefined,
    at: new Date().toISOString(),
  }

  if (active) {
    active.callsUsed += 1
    active.records.push(record)
  }

  return content
}
