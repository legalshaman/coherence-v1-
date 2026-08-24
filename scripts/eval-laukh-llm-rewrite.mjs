#!/usr/bin/env node
/**
 * GuRE-style LLM reformulation on empty authority hits, then re-retrieve.
 *
 * Usage:
 *   node --experimental-strip-types scripts/eval-laukh-llm-rewrite.mjs [fixtures.json]
 *
 * Requires OPENROUTER_API_KEY. No Exa.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chatText, openRouterConfig } from './lib/openrouter.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')
const fixturePath =
  process.argv[2] || path.join(META_AB, 'laukh_live_arctic_fresh.json')

const { classifyUkTaxonomy } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/ukTaxonomy.ts')).href
)
const { isAllowedAuthorityUrl, authorityTierForUrl, authorityScore } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityAllowlist.ts')).href
)
const { evaluateSeedPage } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityMatch.ts')).href
)
const { firmPagePassesTopicGate } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityTopicGate.ts')).href
)
const { prepareAuthorityRetrievalText } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityQueryRewrite.ts')).href
)

function parseReformulationResponse(raw, original) {
  const text = String(raw || '')
    .replace(/^```[\w]*\s*/i, '')
    .replace(/```$/i, '')
    .trim()
  if (/^REFUSE\b/i.test(text)) return { kind: 'refuse', text: '' }
  const cleaned = text
    .replace(/^["']|["']$/g, '')
    .replace(/^(reformulated question|question)\s*:\s*/i, '')
    .trim()
  if (!cleaned || cleaned.length < 8) return { kind: 'reformulation', text: original }
  return { kind: 'reformulation', text: cleaned.slice(0, 420) }
}

const seed = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authoritySeed.json'), 'utf8'),
)
const firmIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityFirmIndex.json'), 'utf8'),
)

const REWRITE_SYSTEM = `You help a UK access-to-justice search product rewrite a lay Reddit post into ONE clear retrieval question.
You are NOT a lawyer and must not give legal advice or predict outcomes.

Rules:
1. Preserve the user's facts; do not invent parties, statutes, or conclusions.
2. Include UK legal topic words a GOV.UK / Citizens Advice / ACAS page would use (e.g. road traffic accident, duty to stop, working time, night work, national minimum wage, neighbour disputes, trees boundary, misrepresentation on CV, references, wildlife injured animal).
3. Prefer one short question (max ~2 sentences).
4. UK wording only (no US "lawsuit" / "statute of limitations").
5. If already clear, return it with topic keywords added.
6. Reply with only the reformulated question — no preamble.`

function suggestMatter(text, taxMatter) {
  if (taxMatter && taxMatter !== 'unknown') return taxMatter
  const t = text.toLowerCase()
  if (/\b(parking\s+fine|parking\s+ticket|pcn|box\s+junction|traffic\s+fine|police\s+controlled|police\s+waving|penalty\s+points)\b/.test(t))
    return 'other'
  if (/\b(road\s+traffic|hit\s+a\s+parked|duty\s+to\s+(stop|report)|motor\s+insurance)\b/.test(t))
    return 'other'
  if (/\b(facebook\s+group|group\s+renamed|university\s+disciplinary|student\s+complaint)\b/.test(t))
    return 'other'
  if (/\bjury\b/.test(t)) return 'other'
  if (/\b(gym|fitness\s+membership|airline|flight)\b/.test(t)) return 'consumer'
  if (/\b(yodel|parcel|courier|royal\s+mail)\b/.test(t)) return 'consumer'
  if (/\b(iva|individual\s+voluntary|bailiff|mortgage)\b/.test(t)) return 'debt'
  if (
    /\b(landlord|tenant|tenancy|deposit\s+protection|evict|section\s*21|leasehold|neighbour\s+disputes|cut\s+down\s+hedge|trees?\s+boundary)\b/.test(
      t,
    )
  )
    return 'housing'
  if (
    /\b(employer|sacked|dismissed|\bpip\b|unfair\s+dismissal|acas|harassment|bullying|stalking|stalker|working\s+time|night\s+work|national\s+minimum|misrepresentation|references|cv\b)\b/.test(
      t,
    )
  )
    return 'employment'
  if (/\b(police|nfa|no\s+further\s+action|confiscated|seized|wildlife)\b/.test(t)) return 'crime'
  if (/\b(divorce|child\s+arrangements|custody|probate|inherit|abroad)\b/.test(t)) return 'family'
  if (/\b(grandparents?\s+rights|parental\s+responsibility|elective\s+home\s+education|school\s+attendance)\b/.test(t))
    return 'family'
  if (/\b(disrepair|housing\s+health|infestation|bed.?bugs?)\b/.test(t)) return 'housing'
  if (/\b(county\s+court\s+claim|acknowledgement\s+of\s+service)\b/.test(t)) return 'consumer'
  if (/\b(faulty|refund|trader|warranty|consumer\s+rights|garage|dealer)\b/.test(t))
    return 'consumer'
  return 'other'
}

function retrieveAuthorityLocal(text, confirmedReformulation, limit = 5, taxMatter) {
  const prep = prepareAuthorityRetrievalText({
    original: text || '',
    confirmedReformulation,
  })
  const t = prep.retrievalText.toLowerCase()
  const gateMatter = suggestMatter(t, taxMatter)
  const hits = []
  for (const page of seed.pages) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    hits.push({
      id: page.id,
      title: page.title,
      url: page.url,
      tier: authorityTierForUrl(page.url),
      score: authorityScore(page.url, 0) + ev.matchPts,
      matchedKeywords: ev.matched,
      firm: page.firm,
      rewrite: prep.source,
    })
  }
  for (const page of firmIndex.pages) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    if (!firmPagePassesTopicGate(page, gateMatter)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    const tier = authorityTierForUrl(page.url)
    if (
      tier === 'firm' &&
      (!ev.matched.some((m) => String(m).includes(' ')) || ev.matchPts < 24)
    )
      continue
    hits.push({
      id: page.id,
      title: page.title,
      url: page.url,
      tier,
      score: authorityScore(page.url, 0) + ev.matchPts,
      matchedKeywords: ev.matched,
      firm: page.firm,
      rewrite: prep.source,
    })
  }
  return {
    hits: hits.sort((a, b) => b.score - a.score).slice(0, limit),
    prep,
    gateMatter,
  }
}

async function llmRewrite(original) {
  const raw = await chatText({
    system: REWRITE_SYSTEM,
    user: `Lay UK Reddit post:\n\n${original.slice(0, 3500)}\n\nReformulated retrieval question:`,
    temperature: 0.15,
  })
  if (!raw) return null
  const parsed = parseReformulationResponse(raw, original)
  if (parsed.kind !== 'reformulation' || !parsed.text) return null
  return parsed.text
}

const { apiKey } = openRouterConfig()
if (!apiKey) {
  console.error('OPENROUTER_API_KEY not set — cannot run LLM rewrite eval')
  process.exit(1)
}

const fixtures = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
const emptyIds = []
const baselineEmpty = []

for (const f of fixtures) {
  const text = f.query || f.title || ''
  const tax = classifyUkTaxonomy(text)
  const matterBefore = tax?.matterType || 'unknown'
  const { hits } = retrieveAuthorityLocal(text, null, 5, matterBefore)
  if (!hits.length) {
    emptyIds.push(f.id)
    baselineEmpty.push(f)
  }
}

console.log(`Baseline empty: ${baselineEmpty.length}/${fixtures.length}`)

const trials = []
for (const f of baselineEmpty) {
  const text = f.query || f.title || ''
  const tax = classifyUkTaxonomy(text)
  const matterBefore = tax?.matterType || 'unknown'
  process.stdout.write(`Rewriting ${f.id}… `)
  const rewritten = await llmRewrite(text)
  if (!rewritten) {
    console.log('LLM fail')
    trials.push({
      id: f.id,
      title: f.title,
      url: f.url,
      llmOk: false,
      rewritten: null,
      hitCount: 0,
      topHits: [],
    })
    continue
  }
  const { hits, prep, gateMatter } = retrieveAuthorityLocal(
    text,
    rewritten,
    5,
    matterBefore,
  )
  console.log(
    hits.length
      ? `→ ${hits.length} hits (${hits[0]?.id})`
      : `→ still empty (matter ${gateMatter})`,
  )
  trials.push({
    id: f.id,
    title: f.title,
    url: f.url,
    flair: f.flair || '',
    llmOk: true,
    rewritten,
    cues: prep.injectedCues,
    rewriteSource: prep.source,
    gateMatter,
    hitCount: hits.length,
    topHits: hits.slice(0, 3).map((h) => ({
      id: h.id,
      tier: h.tier,
      score: h.score,
      kws: h.matchedKeywords.slice(0, 4),
    })),
  })
}

const rescued = trials.filter((t) => t.hitCount > 0)
const stillEmpty = trials.filter((t) => !t.hitCount)

const summary = {
  at: new Date().toISOString(),
  fixture: path.basename(fixturePath),
  model: openRouterConfig().model,
  baselineEmpty: baselineEmpty.length,
  llmRescued: rescued.length,
  stillEmptyAfterLlm: stillEmpty.length,
  rescueRate: baselineEmpty.length
    ? Number((rescued.length / baselineEmpty.length).toFixed(3))
    : null,
}

const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
const outJson = path.join(META_AB, `${stamp}_laukh-llm-rewrite.json`)
const outMd = path.join(META_AB, `${stamp}_laukh-llm-rewrite.md`)
const stableJson = path.join(META_AB, '20260821_laukh-llm-rewrite.json')
const stableMd = path.join(META_AB, '20260821_laukh-llm-rewrite.md')

const md = `# LAUK empties — GuRE-style LLM rewrite then retrieve

Generated: ${summary.at}  
Fixture: \`${summary.fixture}\` · model \`${summary.model}\`  
**No Exa** — OpenRouter rewrite + offline seeds/firms.

## Summary
| Signal | Result |
|--------|--------|
| Baseline empty (cues only) | **${summary.baselineEmpty}** |
| Rescued by LLM rewrite | **${summary.llmRescued}** (${Math.round((summary.rescueRate || 0) * 100)}%) |
| Still empty | **${summary.stillEmptyAfterLlm}** |

## Rescued (${rescued.length})
${rescued
  .map(
    (t) =>
      `- **[${t.title}](${t.url})** → \`${t.topHits.map((h) => h.id).join(', ')}\`\n  - Rewrite: _${(t.rewritten || '').slice(0, 180)}_`,
  )
  .join('\n') || '_none_'}

## Still empty — seed candidates (${stillEmpty.length})
${stillEmpty
  .map(
    (t) =>
      `- **[${t.title}](${t.url})** · flair=\`${t.flair}\`\n  - Rewrite: _${(t.rewritten || '(llm fail)').slice(0, 220)}_`,
  )
  .join('\n') || '_none_'}
`

fs.writeFileSync(outJson, JSON.stringify({ summary, trials }, null, 2))
fs.writeFileSync(stableJson, JSON.stringify({ summary, trials }, null, 2))
fs.writeFileSync(outMd, md)
fs.writeFileSync(stableMd, md)

console.log('\n' + JSON.stringify(summary, null, 2))
console.log(`wrote ${stableMd}`)
