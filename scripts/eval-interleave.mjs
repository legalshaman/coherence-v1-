#!/usr/bin/env node
/**
 * T4 — Team-draft interleaving: ranker A (raw) vs B (style + context).
 *
 * Usage:
 *   npm run eval:interleave
 *
 * Writes report under LS R&D/_Meta/ab-runs/
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')

const GLOSSARY = [
  [/\bhome office\b/gi, 'Home Office UKVI'],
  [/\bilr\b/gi, 'indefinite leave to remain ILR'],
  [/\bsection\s*21\b/gi, 'section 21 Housing Act 1988 notice seeking possession'],
  [/\bsection\s*8\b/gi, 'section 8 Housing Act 1988 notice seeking possession'],
  [/\bdeposit\b/gi, 'tenancy deposit'],
  [/\bmydeposits\b/gi, 'mydeposits authorised tenancy deposit scheme'],
  [/\breposit\b/gi, 'Reposit deposit alternative scheme'],
  [/\bdps\b/gi, 'Deposit Protection Service DPS'],
  [/\bast\b/gi, 'assured shorthold tenancy AST'],
  [/\bflatmate\b/gi, 'joint tenant housemate'],
  [/\bsacked\b/gi, 'dismissed terminated employment'],
  [/\bfired\b/gi, 'dismissed'],
  [/\bredundan(?:cy|t)\b/gi, 'redundancy'],
  [/\bconstructive dismissal\b/gi, 'constructive unfair dismissal'],
  [/\bunfair dismissal\b/gi, 'unfair dismissal Employment Rights Act'],
  [/\bacas\b/gi, 'ACAS early conciliation'],
  [/\bwages?\b/gi, 'wages unpaid wages unlawful deduction'],
  [/\brepossess(?:ion|ed)?\b/gi, 'mortgage possession repossession'],
  [/\bbailiff\b/gi, 'county court bailiff enforcement'],
  [/\bchild trust fund\b/gi, 'Child Trust Fund CTF'],
  [/\be-?bike\b/gi, 'electrically assisted pedal cycle EAPC'],
]

const CONTEXT_BY_INTENT = {
  procedure: 'intent:procedure role:seeker guidance steps',
  particular_resource: 'intent:particular_resource precision resource',
  characterization: 'intent:characterization legal frame',
  remedy_outcome: 'intent:remedy_outcome outcome task',
  interest_browse: 'intent:interest_browse browse',
}

function styleTranslate(text) {
  let out = text
  for (const [re, rep] of GLOSSARY) out = out.replace(re, rep)
  return out.replace(/\s+/g, ' ').trim()
}

function tokenize(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
}

function scoreDoc(queryText, doc) {
  const q = new Set(tokenize(queryText))
  const d = tokenize(`${doc.title} ${doc.terms}`)
  let score = 0
  for (const t of d) {
    if (q.has(t)) score += 1
  }
  // light length prior so style expansion can help without dominating noise
  return score
}

function rank(queryText, docs, k = 10) {
  return [...docs]
    .map((doc) => ({ id: doc.id, score: scoreDoc(queryText, doc) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, k)
}

/** Team-draft interleaving (Schuth-style simplified). */
function teamDraft(listA, listB, k = 10, startWith = 'A') {
  const out = []
  const used = new Set()
  let iA = 0
  let iB = 0
  let next = startWith
  while (out.length < k && (iA < listA.length || iB < listB.length)) {
    if (next === 'A') {
      while (iA < listA.length && used.has(listA[iA].id)) iA += 1
      if (iA < listA.length) {
        const item = listA[iA++]
        used.add(item.id)
        out.push({ id: item.id, credit: 'A', score: item.score })
      }
      next = 'B'
    } else {
      while (iB < listB.length && used.has(listB[iB].id)) iB += 1
      if (iB < listB.length) {
        const item = listB[iB++]
        used.add(item.id)
        out.push({ id: item.id, credit: 'B', score: item.score })
      }
      next = 'A'
    }
  }
  return out
}

/** Debiased: credit every relevant in top-k from start-A and start-B drafts. */
function debiasedClickCredits(listA, listB, relevant, k = 10) {
  const credits = []
  for (const start of ['A', 'B']) {
    const interleaved = teamDraft(listA, listB, k, start)
    for (const slot of interleaved) {
      if (relevant.has(slot.id)) credits.push(slot.credit)
    }
  }
  return credits
}

function precisionAtK(rankedIds, relevant, k = 5) {
  const top = rankedIds.slice(0, k)
  const hits = top.filter((id) => relevant.has(id)).length
  return hits / k
}

function maxRR(rankedIds, relevant) {
  for (let i = 0; i < rankedIds.length; i++) {
    if (relevant.has(rankedIds[i])) return 1 / (i + 1)
  }
  return 0
}

function sideBySideWinner(pA, pB, eps = 1e-9) {
  if (Math.abs(pA - pB) <= eps) return 'tie'
  return pA > pB ? 'A' : 'B'
}

function interleaveWinner(creditsOnClicks) {
  const a = creditsOnClicks.filter((c) => c === 'A').length
  const b = creditsOnClicks.filter((c) => c === 'B').length
  if (a === b) return 'tie'
  return a > b ? 'A' : 'B'
}

const candidates = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests/fixtures/interleave-candidates.json'), 'utf8'),
)
const queriesDoc = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests/fixtures/interleave-queries.json'), 'utf8'),
)

const docs = candidates.docs
const rows = []

let sbA = 0
let sbB = 0
let sbTie = 0
let ilA = 0
let ilB = 0
let ilTie = 0
let agree = 0
let disagree = 0
const metricBuckets = {}

for (const q of queriesDoc.queries) {
  const relevant = new Set(q.relevant)
  const textA = q.query
  const textB = `${styleTranslate(q.query)} ${CONTEXT_BY_INTENT[q.intent] || ''} matter:uk`
  const rankA = rank(textA, docs, 10)
  const rankB = rank(textB, docs, 10)
  const interleaved = teamDraft(rankA, rankB, 10, 'A')
  const clickCredits = debiasedClickCredits(rankA, rankB, relevant, 10)

  const pA = precisionAtK(
    rankA.map((r) => r.id),
    relevant,
    5,
  )
  const pB = precisionAtK(
    rankB.map((r) => r.id),
    relevant,
    5,
  )
  const rrA = maxRR(
    rankA.map((r) => r.id),
    relevant,
  )
  const rrB = maxRR(
    rankB.map((r) => r.id),
    relevant,
  )

  const sb = sideBySideWinner(pA, pB)
  const il = interleaveWinner(clickCredits)

  if (sb === 'A') sbA += 1
  else if (sb === 'B') sbB += 1
  else sbTie += 1
  if (il === 'A') ilA += 1
  else if (il === 'B') ilB += 1
  else ilTie += 1
  if (sb === il) agree += 1
  else disagree += 1

  const metric = q.abPrimaryMetric
  if (!metricBuckets[metric]) metricBuckets[metric] = { n: 0, pA: 0, pB: 0, ilB: 0 }
  metricBuckets[metric].n += 1
  metricBuckets[metric].pA += pA
  metricBuckets[metric].pB += pB
  if (il === 'B') metricBuckets[metric].ilB += 1

  rows.push({
    id: q.id,
    intent: q.intent,
    abPrimaryMetric: metric,
    pAt5_A: Number(pA.toFixed(3)),
    pAt5_B: Number(pB.toFixed(3)),
    maxRR_A: Number(rrA.toFixed(3)),
    maxRR_B: Number(rrB.toFixed(3)),
    sideBySide: sb,
    interleave: il,
    clickCredits,
    interleavedTop5: interleaved.slice(0, 5).map((s) => `${s.credit}:${s.id}`),
  })
}

const n = rows.length
const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
const outJson = path.join(META_AB, `${stamp}_interleave-style-ab.json`)
const outMd = path.join(META_AB, `${stamp}_interleave-style-ab.md`)
const stableJson = path.join(META_AB, '20260820_interleave-style-ab.json')
const stableMd = path.join(META_AB, '20260820_interleave-style-ab.md')

const summary = {
  at: new Date().toISOString(),
  n,
  sideBySide: { A: sbA, B: sbB, tie: sbTie },
  interleave: { A: ilA, B: ilB, tie: ilTie },
  agreement: { agree, disagree },
  meanPAt5: {
    A: Number((rows.reduce((s, r) => s + r.pAt5_A, 0) / n).toFixed(4)),
    B: Number((rows.reduce((s, r) => s + r.pAt5_B, 0) / n).toFixed(4)),
  },
  meanMaxRR: {
    A: Number((rows.reduce((s, r) => s + r.maxRR_A, 0) / n).toFixed(4)),
    B: Number((rows.reduce((s, r) => s + r.maxRR_B, 0) / n).toFixed(4)),
  },
  byMetric: Object.fromEntries(
    Object.entries(metricBuckets).map(([k, v]) => [
      k,
      {
        n: v.n,
        meanPAt5_A: Number((v.pA / v.n).toFixed(4)),
        meanPAt5_B: Number((v.pB / v.n).toFixed(4)),
        interleaveB_wins: v.ilB,
      },
    ]),
  ),
  note:
    'Arm A = raw lay query. Arm B = glossary style + intent context tokens. Debiased team-draft (start-A + start-B); credits = all relevants in top-k per draft.',
}

const report = { summary, rows }
fs.mkdirSync(META_AB, { recursive: true })
fs.writeFileSync(outJson, JSON.stringify(report, null, 2))
fs.writeFileSync(stableJson, JSON.stringify(report, null, 2))

const md = `# Interleaving vs side-by-side AB — style-off (A) vs style+context (B)

Generated: ${summary.at}  
Fixtures: **${n}** LAUK-derived queries · team-draft interleaving (Schuth-style)  
Literature: Wiggers2024 · Shao2023 intent metrics · Implementation Tickets T4

## Verdict

| Method | A wins | B wins | Ties |
|--------|--------|--------|------|
| Side-by-side P@5 | ${sbA} | ${sbB} | ${sbTie} |
| Interleaving (click credit) | ${ilA} | ${ilB} | ${ilTie} |

- Mean P@5: A **${summary.meanPAt5.A}** · B **${summary.meanPAt5.B}**
- Mean MaxRR: A **${summary.meanMaxRR.A}** · B **${summary.meanMaxRR.B}**
- Agreement (same winner label): **${agree}/${n}** · Disagree: **${disagree}/${n}**

### Sensitivity read
Interleaving non-ties: **${n - ilTie}** · Side-by-side non-ties: **${n - sbTie}**.  
${
  n - ilTie >= n - sbTie
    ? 'Interleaving is at least as decisive as classic P@5 on this fixture set (more or equal non-ties).'
    : 'Side-by-side produced more non-ties here — treat as a small-n artefact; re-check before shipping (Wiggers: classic A/B often underpowered).'
}
${
  disagree > 0
    ? `Disagreements (${disagree}): investigate position bias before preferring the ranker (falsify rule at n≥50).`
    : 'No disagreements between methods on winner labels.'
}

## Intent-conditioned buckets (abPrimaryMetric)

| Metric | n | mean P@5 A | mean P@5 B | Interleave B wins |
|--------|---|------------|------------|-------------------|
${Object.entries(summary.byMetric)
  .map(
    ([k, v]) =>
      `| \`${k}\` | ${v.n} | ${v.meanPAt5_A} | ${v.meanPAt5_B} | ${v.interleaveB_wins} |`,
  )
  .join('\n')}

## Product wiring
- Live logger: \`coherence-intake/src/lib/searchAnalytics.ts\` consumes \`session.abPrimaryMetric\`
- Services / OSLAW log impression, click, dwell, step_click
- Frame chips log \`frame_confirm\` for \`frame_confirm_rate\`

## Per-query (head)

| id | metric | P@5 A | P@5 B | SB | IL |
|----|--------|-------|-------|----|----|
${rows
  .slice(0, 12)
  .map(
    (r) =>
      `| ${r.id} | \`${r.abPrimaryMetric}\` | ${r.pAt5_A} | ${r.pAt5_B} | ${r.sideBySide} | ${r.interleave} |`,
  )
  .join('\n')}

Full JSON: \`${path.basename(stableJson)}\`
`

fs.writeFileSync(outMd, md)
fs.writeFileSync(stableMd, md)

console.log(`n=${n}`)
console.log(`side-by-side A/B/tie = ${sbA}/${sbB}/${sbTie}`)
console.log(`interleave   A/B/tie = ${ilA}/${ilB}/${ilTie}`)
console.log(`agree/disagree = ${agree}/${disagree}`)
console.log(`mean P@5 A=${summary.meanPAt5.A} B=${summary.meanPAt5.B}`)
console.log(`wrote ${stableMd}`)

const pass = n >= 30
if (!pass) {
  console.error(`FAIL: need ≥30 fixtures, got ${n}`)
  process.exit(1)
}
console.log('PASS')
process.exit(0)
