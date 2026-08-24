#!/usr/bin/env node
/**
 * For empty authority hits on a fixture: Exa fallback once per topicKey, then re-check.
 *
 * Usage:
 *   node --experimental-strip-types scripts/exa-fallback-empties.mjs [fixtures.json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META = path.resolve(ROOT, '../LS R&D/_Meta')
const META_AB = path.join(META, 'ab-runs')
const fixturePath =
  process.argv[2] || path.join(META_AB, 'laukh_live_arctic_new.json')
const dryRun = process.argv.includes('--dry-run')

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
const { authorityTopicKey } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityTopicKey.ts')).href
)

function loadJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

let seed = loadJson(path.join(ROOT, 'src/data/authoritySeed.json'))
let firmIndex = loadJson(path.join(ROOT, 'src/data/authorityFirmIndex.json'))
let exaIndex = loadJson(path.join(ROOT, 'src/data/authorityExaIndex.json'))

function suggestMatter(text, taxMatter) {
  if (taxMatter && taxMatter !== 'unknown') return taxMatter
  const t = text.toLowerCase()
  if (/\b(landlord|tenant|tenancy|evict|section\s*21|leasehold|deposit)\b/.test(t)) return 'housing'
  if (/\b(employer|sacked|dismissed|holiday\s+pay|acas|redundan)\b/.test(t)) return 'employment'
  if (/\b(divorce|child\s+arrangements|probate|inherit)\b/.test(t)) return 'family'
  if (/\b(police|fraud|stalk|threat)\b/.test(t)) return 'crime'
  if (/\b(faulty|refund|trader|warranty|consumer|roofer|builder)\b/.test(t)) return 'consumer'
  if (/\b(debt|bailiff|iva)\b/.test(t)) return 'debt'
  return 'other'
}

function retrieve(text, taxMatter) {
  const prep = prepareAuthorityRetrievalText({ original: text || '' })
  const t = prep.retrievalText.toLowerCase()
  const gateMatter = suggestMatter(t, taxMatter)
  const hits = []
  for (const page of [...seed.pages, ...(exaIndex.pages || [])]) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    hits.push({
      id: page.id,
      score: authorityScore(page.url, 0) + ev.matchPts,
      tier: authorityTierForUrl(page.url),
    })
  }
  for (const page of firmIndex.pages) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    if (!firmPagePassesTopicGate(page, gateMatter)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    if (!ev.matched.some((m) => String(m).includes(' ')) || ev.matchPts < 24) continue
    hits.push({
      id: page.id,
      score: authorityScore(page.url, 0) + ev.matchPts,
      tier: 'firm',
    })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 5)
}

function reloadExaIndex() {
  exaIndex = loadJson(path.join(ROOT, 'src/data/authorityExaIndex.json'))
}

const fixtures = loadJson(fixturePath)
const empties = []
for (const f of fixtures) {
  const text = f.query || f.title || ''
  const tax = classifyUkTaxonomy(text)
  const matter = tax?.matterType || 'unknown'
  const hits = retrieve(text, matter)
  if (!hits.length) {
    empties.push({
      id: f.id,
      title: f.title,
      query: text,
      topicKey: authorityTopicKey(`${f.title || ''} ${text}`),
      flair: f.flair || '',
    })
  }
}

console.log(`Fixture ${path.basename(fixturePath)}: ${empties.length}/${fixtures.length} empty`)

const byTopic = new Map()
for (const e of empties) {
  if (!byTopic.has(e.topicKey)) byTopic.set(e.topicKey, [])
  byTopic.get(e.topicKey).push(e)
}

const py = path.join(META, 'scripts/exa_authority_fallback.py')
const venvPy = path.join(META, '.venv/bin/python')
const results = []

for (const [topicKey, rows] of byTopic) {
  const sample = rows[0]
  const already = Boolean(exaIndex.topics?.[topicKey]?.pageIds?.length)
  console.log(
    `\n[${topicKey}] ${rows.length} post(s) — ${already ? 'cache hit' : dryRun ? 'dry-run' : 'Exa…'}`,
  )
  console.log(`  e.g. ${sample.title}`)

  if (already) {
    results.push({ topicKey, exaCalled: false, alreadyIndexed: true, posts: rows.map((r) => r.id) })
    continue
  }
  if (dryRun) {
    results.push({ topicKey, exaCalled: false, dryRun: true, posts: rows.map((r) => r.id) })
    continue
  }

  // Prefer a short retrieval-oriented query from title + first 240 chars
  const q = `${sample.title}. ${(sample.query || '').replace(/\s+/g, ' ').slice(0, 280)}`
  const args = [py, '--topic-key', topicKey, '--query', q, '--num', '6']
  const r = spawnSync(venvPy, args, {
    encoding: 'utf8',
    env: { ...process.env, HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '' },
  })
  if (r.stderr) process.stderr.write(r.stderr)
  if (r.status !== 0) {
    console.error(`Exa failed for ${topicKey}:`, r.stdout || r.status)
    results.push({ topicKey, exaCalled: true, error: true, posts: rows.map((x) => x.id) })
    continue
  }
  reloadExaIndex()
  results.push({
    topicKey,
    exaCalled: true,
    alreadyIndexed: false,
    pagesNow: exaIndex.topics?.[topicKey]?.pageIds?.length || 0,
    posts: rows.map((x) => x.id),
  })
}

// Re-check empties after indexing
reloadExaIndex()
let rescued = 0
const still = []
for (const e of empties) {
  const f = fixtures.find((x) => x.id === e.id)
  const tax = classifyUkTaxonomy(f.query || f.title || '')
  const hits = retrieve(f.query || f.title || '', tax?.matterType || 'unknown')
  if (hits.length) rescued += 1
  else still.push({ id: e.id, title: e.title, topicKey: e.topicKey })
}

const summary = {
  at: new Date().toISOString(),
  fixture: path.basename(fixturePath),
  baselineEmpty: empties.length,
  topicsTouched: byTopic.size,
  rescuedAfterExa: rescued,
  stillEmpty: still.length,
  still,
  results,
}
const out = path.join(META_AB, '20260821_exa-fallback-new-batch.json')
fs.writeFileSync(out, JSON.stringify(summary, null, 2))
console.log('\n' + JSON.stringify(summary, null, 2))
console.log(`wrote ${out}`)
