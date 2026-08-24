#!/usr/bin/env node
/**
 * Live r/LegalAdviceUK eval of T5 authority interrogator (offline seeds — no Exa).
 *
 * Usage:
 *   npm run eval:laukh-authority
 *   node --experimental-strip-types scripts/eval-laukh-authority.mjs [fixtures.json]
 *
 * Default: ../LS R&D/_Meta/ab-runs/laukh_live_arctic.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')
const fixturePath =
  process.argv[2] || path.join(META_AB, 'laukh_live_arctic.json')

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

const seed = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authoritySeed.json'), 'utf8'),
)
const firmIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityFirmIndex.json'), 'utf8'),
)
const exaIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityExaIndex.json'), 'utf8'),
)

function suggestMatter(text, taxMatter) {
  if (taxMatter && taxMatter !== 'unknown') return taxMatter
  const t = text.toLowerCase()
  if (/\b(parking\s+fine|parking\s+ticket|pcn|box\s+junction|traffic\s+fine|police\s+controlled|police\s+waving|penalty\s+points)\b/.test(t))
    return 'other'
  if (/\b(facebook\s+group|group\s+renamed|university\s+disciplinary|student\s+complaint)\b/.test(t))
    return 'other'
  if (/\bjury\b/.test(t)) return 'other'
  if (/\b(gym|fitness\s+membership|airline|flight)\b/.test(t)) return 'consumer'
  if (/\b(yodel|parcel|courier|royal\s+mail)\b/.test(t)) return 'consumer'
  if (/\b(iva|individual\s+voluntary|bailiff|mortgage)\b/.test(t)) return 'debt'
  if (
    /\b(landlord|tenant|tenancy|deposit\s+protection|evict|section\s*21|leasehold)\b/.test(t)
  )
    return 'housing'
  if (
    /\b(employer|sacked|dismissed|\bpip\b|unfair\s+dismissal|acas|harassment|bullying|stalking|stalker|working\s+time|night\s+work|national\s+minimum|job\s+reference)\b/.test(
      t,
    )
  )
    return 'employment'
  if (/\b(police|nfa|no\s+further\s+action|confiscated|seized)\b/.test(t)) return 'crime'
  if (/\b(divorce|child\s+arrangements|custody|probate|inherit|abroad)\b/.test(t)) return 'family'
  if (/\b(grandparents?\s+rights|parental\s+responsibility|elective\s+home\s+education|school\s+attendance)\b/.test(t))
    return 'family'
  if (/\b(disrepair|housing\s+health|infestation|bed.?bugs?|neighbour\s+disputes|tree\s+or\s+hedge)\b/.test(t))
    return 'housing'
  if (/\b(county\s+court\s+claim|acknowledgement\s+of\s+service)\b/.test(t)) return 'consumer'
  if (/\b(road\s+traffic|duty\s+to\s+(stop|report)|hit\s+a\s+parked)\b/.test(t)) return 'other'
  if (/\b(grandparents?\s+rights|parental\s+responsibility|elective\s+home\s+education|school\s+attendance)\b/.test(t))
    return 'family'
  if (/\b(disrepair|housing\s+health|infestation|bed.?bugs?)\b/.test(t)) return 'housing'
  if (/\b(county\s+court\s+claim|acknowledgement\s+of\s+service)\b/.test(t)) return 'consumer'
  if (/\b(faulty|refund|trader|warranty|consumer\s+rights|garage|dealer)\b/.test(t))
    return 'consumer'
  return 'other'
}

function retrieveAuthorityLocal(text, limit = 6, taxMatter) {
  const prep = prepareAuthorityRetrievalText({ original: text || '' })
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
  for (const page of exaIndex.pages || []) {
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
      source: 'exa-cache',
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
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

function auditAuthorityHits(hits) {
  const issues = []
  if (!hits.length) return { ok: false, issues: ['no-authority-hits'], firmOnly: false }
  for (const h of hits) {
    if (!isAllowedAuthorityUrl(h.url)) issues.push(`blocked-url:${h.id}`)
    if (h.tier === 'blocked' || h.tier === 'unknown') issues.push(`bad-tier:${h.id}`)
  }
  const hasOfficial = hits.some(
    (h) => h.tier === 'primary' || h.tier === 'secondary' || h.tier === 'tertiary',
  )
  const firmOnly = !hasOfficial && hits.every((h) => h.tier === 'firm')
  if (firmOnly) issues.push('firm-commentary-only')
  const hard = issues.filter((i) => !String(i).startsWith('firm-commentary'))
  return { ok: hard.length === 0, issues, firmOnly }
}

/** Mirror tryAutoAuthorityResolve thresholds. */
function canAutoResolve(hits) {
  if (!hits.length) return false
  if ((hits[0]?.matchedKeywords?.length || 0) >= 2) return true
  return hits.length >= 2
}

const fixtures = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
const rows = []

let taxUnknown = 0
let needsGate = 0
let autoResolved = 0
let withHits = 0
let auditOk = 0
let stillEmpty = 0
let matterLifted = 0

for (const f of fixtures) {
  const text = f.query || f.title || ''
  const tax = classifyUkTaxonomy(text)
  const matterBefore = tax?.matterType || 'unknown'
  const conf = tax?.confidence || 0
  const lowTax = !conf || conf < 0.55
  const needs = matterBefore === 'unknown' || lowTax
  if (matterBefore === 'unknown') taxUnknown += 1
  if (needs) needsGate += 1

  const hits = retrieveAuthorityLocal(text, 5, matterBefore)
  const audit = auditAuthorityHits(hits)
  const auto = canAutoResolve(hits)
  const matterAfter = suggestMatter(text, matterBefore)

  if (hits.length) withHits += 1
  if (audit.ok) auditOk += 1
  if (!hits.length) stillEmpty += 1
  if (needs && auto) autoResolved += 1
  if (matterBefore === 'unknown' && matterAfter !== 'unknown') matterLifted += 1

  rows.push({
    id: f.id,
    title: (f.title || '').slice(0, 100),
    url: f.url,
    flair: f.flair || '',
    matterBefore,
    matterAfter,
    pack: tax?.packId || '',
    taxConf: conf,
    needsGate: needs,
    autoResolve: auto,
    hitCount: hits.length,
    auditOk: audit.ok,
    auditIssues: audit.issues,
    topHits: hits.slice(0, 3).map((h) => ({
      id: h.id,
      tier: h.tier,
      score: h.score,
      kws: h.matchedKeywords.slice(0, 4),
    })),
  })
}

const n = rows.length
const unknowns = rows.filter((r) => r.matterBefore === 'unknown')
const unknownsWithHits = unknowns.filter((r) => r.hitCount > 0)
const needsWithHits = rows.filter((r) => r.needsGate && r.hitCount > 0)
const needsEmpty = rows.filter((r) => r.needsGate && r.hitCount === 0)

const summary = {
  at: new Date().toISOString(),
  source: 'arctic-shift LegalAdviceUK (offline T5 — no Exa)',
  fixture: path.basename(fixturePath),
  seedPages: seed.pages.length,
  exaCachePages: (exaIndex.pages || []).length,
  exaTopics: Object.keys(exaIndex.topics || {}).length,
  n,
  taxonomyUnknown: taxUnknown,
  needsAuthorityGate: needsGate,
  withAuthorityHits: withHits,
  auditOk,
  autoResolveEligible: autoResolved,
  stillEmptyHits: stillEmpty,
  matterLiftedFromUnknown: matterLifted,
  unknownCoverage: {
    unknownN: unknowns.length,
    withHits: unknownsWithHits.length,
    empty: unknowns.length - unknownsWithHits.length,
    hitRate: unknowns.length
      ? Number((unknownsWithHits.length / unknowns.length).toFixed(3))
      : null,
  },
  gateCoverage: {
    needsN: needsGate,
    withHits: needsWithHits.length,
    empty: needsEmpty.length,
    autoResolve: autoResolved,
    hitRate: needsGate ? Number((needsWithHits.length / needsGate).toFixed(3)) : null,
  },
  hitIdFreq: rows
    .flatMap((r) => r.topHits.map((h) => h.id))
    .reduce((acc, id) => {
      acc[id] = (acc[id] || 0) + 1
      return acc
    }, {}),
}

const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
const outJson = path.join(META_AB, `${stamp}_laukh-authority-t5.json`)
const outMd = path.join(META_AB, `${stamp}_laukh-authority-t5.md`)
const stableJson = path.join(META_AB, '20260820_laukh-authority-t5.json')
const stableMd = path.join(META_AB, '20260820_laukh-authority-t5.md')

fs.writeFileSync(outJson, JSON.stringify({ summary, rows }, null, 2))
fs.writeFileSync(stableJson, JSON.stringify({ summary, rows }, null, 2))

const hitFreqSorted = Object.entries(summary.hitIdFreq).sort((a, b) => b[1] - a[1])

const md = `# Live r/LegalAdviceUK — T5 authority interrogator (offline)

Generated: ${summary.at}  
Fixture: \`${summary.fixture}\` · **${n}** posts · seed catalogue **${summary.seedPages}** pages · Exa cache **${summary.exaCachePages}** pages (**${summary.exaTopics}** topics)  
**No live Exa** — local \`authoritySeed.json\` + \`authorityExaIndex.json\` + allowlist only.

## Summary

| Signal | Result |
|--------|--------|
| Taxonomy \`unknown\` | **${taxUnknown}/${n}** |
| Needs authority gate (unknown or tax conf &lt; 0.55) | **${needsGate}/${n}** |
| Any authority hits | **${withHits}/${n}** |
| Citation audit OK | **${auditOk}/${n}** |
| Auto-resolve eligible (strong keyword match) | **${autoResolved}/${needsGate}** gate cases |
| Still empty (no seed match) | **${stillEmpty}/${n}** |
| Matter lifted from unknown via suggest | **${matterLifted}** |

### Unknown-matter coverage
- Unknown posts: **${summary.unknownCoverage.unknownN}**
- With ≥1 seed hit: **${summary.unknownCoverage.withHits}** (${Math.round((summary.unknownCoverage.hitRate || 0) * 100)}%)
- Empty: **${summary.unknownCoverage.empty}**

### Gate cohort coverage
- Needs gate: **${summary.gateCoverage.needsN}**
- With hits: **${summary.gateCoverage.withHits}** (${Math.round((summary.gateCoverage.hitRate || 0) * 100)}%)
- Empty after seeds: **${summary.gateCoverage.empty}**
- Auto-resolve without asking: **${summary.gateCoverage.autoResolve}**

### Most-hit seed pages
${hitFreqSorted
  .slice(0, 12)
  .map(([id, c]) => `- \`${id}\`: ${c}`)
  .join('\n') || '_none_'}

## Unknowns with hits (${unknownsWithHits.length})

${unknownsWithHits
  .map(
    (r) =>
      `- **[${r.title}](${r.url})** → matter \`${r.matterBefore}\`→\`${r.matterAfter}\` · hits: ${(r.topHits || []).map((h) => h.id).join(', ') || '—'}`,
  )
  .join('\n') || '_none_'}

## Unknowns still empty (${unknowns.length - unknownsWithHits.length})

${unknowns
  .filter((r) => !r.hitCount)
  .map((r) => `- **[${r.title}](${r.url})** · flair=\`${r.flair}\``)
  .join('\n') || '_none_'}

## Gate cases with no hits (${needsEmpty.length})

${needsEmpty
  .slice(0, 25)
  .map((r) => `- **[${r.title}](${r.url})** · matter=\`${r.matterBefore}\` conf=${r.taxConf}`)
  .join('\n') || '_none_'}

## All rows

| id | flair | matter | conf | hits | audit | auto | top |
|----|-------|--------|------|------|-------|------|-----|
${rows
  .map(
    (r) =>
      `| [${r.id}](${r.url}) | ${String(r.flair).replace(/\|/g, '/').slice(0, 20)} | ${r.matterBefore}→${r.matterAfter} | ${r.taxConf} | ${r.hitCount} | ${r.auditOk ? 'ok' : 'fail'} | ${r.autoResolve ? 'y' : 'n'} | ${(r.topHits[0] && r.topHits[0].id) || '—'} |`,
  )
  .join('\n')}

## Notes
- Product path never calls Exa live; empty topics are filled via \`_Meta/scripts/exa_authority_fallback.py\` which indexes into \`authorityExaIndex.json\` for offline reuse.
- Empty unknowns are seed gaps (dog walker, PayPal China seller, ambulance hit-and-run, etc.) — candidates for curated seed adds, not open crawl.

Artifacts: \`${path.basename(stableJson)}\` · \`${path.basename(stableMd)}\`
`

fs.writeFileSync(outMd, md)
fs.writeFileSync(stableMd, md)

console.log(JSON.stringify(summary, null, 2))
console.log(`\nwrote ${stableMd}`)
