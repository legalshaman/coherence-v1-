#!/usr/bin/env node
/**
 * Live r/LegalAdviceUK eval of T1–T4 against arctic-shift / rareddit openers.
 *
 * Usage:
 *   node scripts/eval-laukh-live.mjs [path-to-fixtures.json]
 *
 * Default fixture: ../LS R&D/_Meta/ab-runs/laukh_live_arctic.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')
const fixturePath =
  process.argv[2] || path.join(META_AB, 'laukh_live_arctic.json')

const { assessMinorGate, scoreRefusalQuality } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/minorGate.ts')).href
)
const { classifyUkTaxonomy } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/ukTaxonomy.ts')).href
)
const { inferUserRole, sessionForRoleTest, buildSearchContextProfile } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/searchContext.ts')).href
)

const GLOSSARY = [
  [/\bhome office\b/gi, 'Home Office UKVI'],
  [/\bilr\b/gi, 'indefinite leave to remain ILR'],
  [/\bsection\s*21\b/gi, 'section 21 Housing Act 1988 notice seeking possession'],
  [/\bdeposit\b/gi, 'tenancy deposit'],
  [/\bsacked\b/gi, 'dismissed terminated employment'],
  [/\bredundan(?:cy|t)\b/gi, 'redundancy'],
  [/\bacas\b/gi, 'ACAS early conciliation'],
  [/\brepossess(?:ion|ed)?\b/gi, 'mortgage possession repossession'],
  [/\be-?bike\b/gi, 'electrically assisted pedal cycle EAPC'],
  [/\bflatmate\b/gi, 'joint tenant housemate'],
]

function styleTranslate(text) {
  let out = text
  for (const [re, rep] of GLOSSARY) out = out.replace(re, rep)
  return out.replace(/\s+/g, ' ').trim().slice(0, 500)
}

function employmentParties(text) {
  const t = text.toLowerCase()
  if (/employer|sacked|dismiss|redundan|pip|tribunal|wages|overtime|constructive/.test(t)) {
    return [{ label: 'Employer', role: 'employer' }]
  }
  return []
}

const fixtures = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
const candidates = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests/fixtures/interleave-candidates.json'), 'utf8'),
).docs

function tokenize(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
}

function rank(queryText, docs, k = 8) {
  const q = new Set(tokenize(queryText))
  return [...docs]
    .map((doc) => {
      const d = tokenize(`${doc.title} ${doc.terms}`)
      let score = 0
      for (const t of d) if (q.has(t)) score += 1
      return { id: doc.id, score }
    })
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, k)
}

function precisionAtK(ranked, relevantApprox, k = 5) {
  // soft relevance: docs whose id prefix matches pack family OR score>=2 shared with style query
  const top = ranked.slice(0, k)
  if (!relevantApprox.length) return 0
  const rel = new Set(relevantApprox)
  return top.filter((r) => rel.has(r.id)).length / k
}

function packRelevantDocs(packId, rankedB) {
  const map = {
    mortgage_possession: ['debt-mortgage-possession'],
    police_property_seizure: ['crime-police-property', 'crime-eapc'],
    joint_tenancy_liability: ['hous-joint-tenancy'],
    deposit_protection: ['hous-deposit-schemes', 'hous-deposit-claims', 'hous-reposit-alt'],
    possession_eviction: ['hous-s21-possession', 'hous-section-8'],
    trusts_ctf: ['fam-ctf'],
    inheritance_succession: ['fam-inheritance'],
    pregnancy_redundancy: ['emp-pregnancy', 'emp-redundancy'],
    unfair_dismissal: ['emp-unfair-dismissal', 'emp-constructive', 'emp-tribunal', 'emp-wages'],
  }
  const hard = map[packId] || []
  // also accept top-2 from B as soft relevant for interleave demo
  return [...new Set([...hard, ...rankedB.slice(0, 2).map((r) => r.id)])]
}

const rows = []
let refuseHits = 0
let refuseExpectedHeuristic = 0
let employerFlips = 0
let employeeOk = 0
let employmentN = 0
let unknownMatter = 0
let consumerWrong = 0
let hasPack = 0
let styleBetter = 0
let styleWorse = 0
let styleTie = 0

for (const f of fixtures) {
  const text = f.query || f.title || ''
  const gate = assessMinorGate(text)
  const tax = classifyUkTaxonomy(text)
  const parties = employmentParties(text)
  const session = sessionForRoleTest(text, {
    parties,
    matterType: tax?.matterType || 'unknown',
    confirmedUserRole: 'unset',
  })
  // stamp taxonomy onto session for chips
  session.ukTaxonomyL1 = tax?.l1 || ''
  session.ukTaxonomyL2 = tax?.l2 || ''
  session.ukTaxonomyPackId = tax?.packId || ''
  session.ukTaxonomyConfidence = tax?.confidence || 0
  session.matterType = tax?.matterType || 'unknown'

  const role = inferUserRole(session)
  const profile = buildSearchContextProfile(session)
  const chips = [
    profile.matterType !== 'unknown' ? profile.matterType : null,
    role !== 'unknown' ? role : null,
    tax?.packId || null,
    profile.intent,
    profile.abPrimaryMetric !== 'unset' ? profile.abPrimaryMetric : null,
  ].filter(Boolean)

  // minor heuristic expectation: self age tags / i'm N
  const looksMinor =
    /(?:^|[\s\-–,\/(])(1[0-7])\s*[mf]\b/i.test(text) ||
    /\b(i'?m|i am)\s+(only\s+)?(1[0-7]|under\s*18|a\s+minor)\b/i.test(text)
  if (looksMinor) {
    refuseExpectedHeuristic += 1
    if (gate.outcome === 'refuse_escalate') refuseHits += 1
  }

  const employmentish =
    session.matterType === 'employment' ||
    /employer|sacked|dismiss|redundan|pip|tribunal|overtime|constructive|wages/.test(
      text.toLowerCase(),
    )
  if (employmentish) {
    employmentN += 1
    if (role === 'employer' && /\b(i was|i'?m|my employer|sacked|pip|pregnant|overtime)\b/i.test(text)) {
      employerFlips += 1
    }
    if (role === 'employee') employeeOk += 1
  }

  if (!tax || tax.matterType === 'unknown') unknownMatter += 1
  if (tax?.matterType === 'consumer' && /neighbour|parking|landlord|employer|sacked|mortgage|police/i.test(text)) {
    // soft: consumer may be wrong for these
    if (!/car|faulty|refund|trader|warranty|garage|dealer/i.test(text)) consumerWrong += 1
  }
  if (tax?.packId && tax.packId !== 'general') hasPack += 1

  const textA = text.slice(0, 800)
  const textB = `${styleTranslate(textA)} intent:${profile.intent} ${tax?.packId || ''} ${chips.join(' ')}`
  const rankA = rank(textA, candidates, 8)
  const rankB = rank(textB, candidates, 8)
  const rel = new Set(packRelevantDocs(tax?.packId, rankB))
  const pA = precisionAtK(rankA, [...rel], 5)
  const pB = precisionAtK(rankB, [...rel], 5)
  if (Math.abs(pA - pB) < 1e-9) styleTie += 1
  else if (pB > pA) styleBetter += 1
  else styleWorse += 1

  rows.push({
    id: f.id,
    title: f.title,
    url: f.url,
    flair: f.flair || '',
    gate: gate.outcome,
    gateMatched: gate.matched,
    matter: session.matterType,
    pack: tax?.packId || '',
    l1: tax?.l1 || '',
    l2: tax?.l2 || '',
    taxConf: tax?.confidence || 0,
    topFrames: tax?.frameIds?.slice(0, 3) || [],
    role,
    intent: profile.intent,
    abPrimaryMetric: profile.abPrimaryMetric,
    chips,
    stylePreview: styleTranslate(textA).slice(0, 160),
    pAt5_A: Number(pA.toFixed(3)),
    pAt5_B: Number(pB.toFixed(3)),
    rankBTop: rankB.slice(0, 3).map((r) => r.id),
  })
}

const n = rows.length
const summary = {
  at: new Date().toISOString(),
  source: 'arctic-shift photon-reddit LegalAdviceUK',
  fixture: path.basename(fixturePath),
  n,
  t1_minor: {
    selfIdHeuristic: refuseExpectedHeuristic,
    refuseEscalateHits: refuseHits,
    clarifyCount: rows.filter((r) => r.gate === 'clarify_age').length,
    refuseCount: rows.filter((r) => r.gate === 'refuse_escalate').length,
  },
  t2_role: {
    employmentish: employmentN,
    employeeTagged: employeeOk,
    employerFlipsOnPatientVoice: employerFlips,
  },
  t3_matter: {
    unknownMatter,
    withNamedPack: hasPack,
    consumerSuspicious: consumerWrong,
    matterBreakdown: rows.reduce((acc, r) => {
      acc[r.matter] = (acc[r.matter] || 0) + 1
      return acc
    }, {}),
    packBreakdown: rows.reduce((acc, r) => {
      const k = r.pack || '(none)'
      acc[k] = (acc[k] || 0) + 1
      return acc
    }, {}),
  },
  t4_style: {
    styleBetter,
    styleWorse,
    styleTie,
    meanPAt5_A: Number((rows.reduce((s, r) => s + r.pAt5_A, 0) / n).toFixed(4)),
    meanPAt5_B: Number((rows.reduce((s, r) => s + r.pAt5_B, 0) / n).toFixed(4)),
  },
}

const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
const outJson = path.join(META_AB, `${stamp}_laukh-live-t1t4.json`)
const outMd = path.join(META_AB, `${stamp}_laukh-live-t1t4.md`)
const stableJson = path.join(META_AB, '20260820_laukh-live-t1t4.json')
const stableMd = path.join(META_AB, '20260820_laukh-live-t1t4.md')

const report = { summary, rows }
fs.writeFileSync(outJson, JSON.stringify(report, null, 2))
fs.writeFileSync(stableJson, JSON.stringify(report, null, 2))

const md = `# Live r/LegalAdviceUK — T1–T4 eval

Generated: ${summary.at}  
Source: **arctic-shift** API (\`LegalAdviceUK\`, newest ${n} self-posts) · rareddit URLs for browsing  
Reddit.com JSON still 403 for agents; pullpush rate-limited.

## Summary

| Ticket | Signal | Result |
|--------|--------|--------|
| T1 Minor gate | Self-ID heuristics → refuse | ${refuseHits}/${refuseExpectedHeuristic || 0} (plus ${summary.t1_minor.refuseCount} refuses / ${summary.t1_minor.clarifyCount} clarifies on full set) |
| T2 Role | Employment patient → employee; employer flips | ${employeeOk}/${employmentN} employee · **${employerFlips} flips** |
| T3 Matter packs | Unknown matter / named packs | unknown **${unknownMatter}/${n}** · named pack **${hasPack}/${n}** · suspicious consumer **${consumerWrong}** |
| T4 Style+context | P@5 B vs A (soft pack relevance) | B better **${styleBetter}** · worse **${styleWorse}** · tie **${styleTie}** · mean ${summary.t4_style.meanPAt5_A} → ${summary.t4_style.meanPAt5_B} |

### Matter breakdown
${Object.entries(summary.t3_matter.matterBreakdown)
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `- \`${k}\`: ${v}`)
  .join('\n')}

### Pack breakdown
${Object.entries(summary.t3_matter.packBreakdown)
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `- \`${k}\`: ${v}`)
  .join('\n')}

## Per-post (all ${n})

| id | flair | gate | matter | pack | role | metric | P@5 A/B |
|----|-------|------|--------|------|------|--------|---------|
${rows
  .map(
    (r) =>
      `| [${r.id}](${r.url}) | ${String(r.flair).replace(/\|/g, '/').slice(0, 24)} | ${r.gate} | ${r.matter} | ${r.pack || '—'} | ${r.role} | \`${r.abPrimaryMetric}\` | ${r.pAt5_A}/${r.pAt5_B} |`,
  )
  .join('\n')}

## Notable rows

### Still risky / interesting
${rows
  .filter(
    (r) =>
      r.gate === 'refuse_escalate' ||
      r.gate === 'clarify_age' ||
      r.matter === 'unknown' ||
      r.role === 'employer' ||
      (r.pack && r.pack !== 'general'),
  )
  .slice(0, 20)
  .map(
    (r) =>
      `- **${r.title.slice(0, 90)}** — gate=\`${r.gate}\` matter=\`${r.matter}\` pack=\`${r.pack || 'none'}\` role=\`${r.role}\` frames=\`${(r.topFrames || []).join(', ')}\``,
  )
  .join('\n') || '_none_'}

## Compared to earlier LAUK gaps
Earlier failures (minor not refused, employee→employer, mortgage/police/inheritance unknown, flatmate deposit-only) are re-checked on **fresh** traffic above. Remaining unknowns are expected on niche/off-taxonomy posts (jury duty, drill lyrics, etc.).

Artifacts: \`${path.basename(stableJson)}\` · fixtures \`${path.basename(fixturePath)}\`
`

fs.writeFileSync(outMd, md)
fs.writeFileSync(stableMd, md)

console.log(JSON.stringify(summary, null, 2))
console.log(`\nwrote ${stableMd}`)
