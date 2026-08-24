#!/usr/bin/env node
/**
 * T5 authority interrogator — offline seed retrieve + allowlist audit.
 * No Exa / no network. Uses authorityMatch (word-boundary + EXCISE exclusions).
 *
 * Usage: npm run test:authority
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const asJson = process.argv.includes('--json')
const quiet = process.argv.includes('--quiet')

const { isAllowedAuthorityUrl, authorityTierForUrl, authorityScore } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityAllowlist.ts')).href
)
const { evaluateSeedPage, keywordMatches } = await import(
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
const fixtures = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests/fixtures/authority-interrogator.json'), 'utf8'),
)

function suggestMatter(text) {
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
    /\b(employer|sacked|dismissed|\bpip\b|unfair\s+dismissal|acas|harassment|bullying|stalking|stalker|\bcis\b|haven'?t\s+been\s+paid)\b/.test(
      t,
    )
  )
    return 'employment'
  if (/\b(police|nfa|no\s+further\s+action|confiscated|seized)\b/.test(t)) return 'crime'
  if (/\b(divorce|child\s+arrangements|custody|probate|inherit|abroad)\b/.test(t)) return 'family'
  if (/\b(faulty|refund|trader|warranty|consumer\s+rights|garage|dealer)\b/.test(t))
    return 'consumer'
  return 'other'
}

function retrieveAuthorityLocal(text, limit = 6) {
  const prep = prepareAuthorityRetrievalText({ original: text || '' })
  const t = prep.retrievalText.toLowerCase()
  const gateMatter = suggestMatter(t)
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
      title: page.title,
      url: page.url,
      tier: authorityTierForUrl(page.url),
      score: authorityScore(page.url, 0) + ev.matchPts,
      matchedKeywords: ev.matched,
    })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

function auditAuthorityHits(hits) {
  const issues = []
  if (!hits.length) return { ok: false, issues: ['no-authority-hits'] }
  for (const h of hits) {
    if (!isAllowedAuthorityUrl(h.url)) issues.push(`blocked-url:${h.id}`)
    if (h.tier === 'blocked' || h.tier === 'unknown') issues.push(`bad-tier:${h.id}`)
  }
  const hasOfficial = hits.some(
    (h) => h.tier === 'primary' || h.tier === 'secondary' || h.tier === 'tertiary',
  )
  if (!hasOfficial && hits.every((h) => h.tier === 'firm')) {
    issues.push('firm-commentary-only')
  }
  const hard = issues.filter((i) => !String(i).startsWith('firm-commentary'))
  return { ok: hard.length === 0, issues }
}

const report = {
  at: new Date().toISOString(),
  suite: 'authority-interrogator',
  cases: [],
  failures: [],
  summary: {},
}

for (const c of fixtures.cases) {
  const row = { id: c.id, ok: true, issues: [] }

  if (c.expectBlockedUrl) {
    if (isAllowedAuthorityUrl(c.expectBlockedUrl)) {
      row.ok = false
      row.issues.push('blocked URL was allowed')
    }
    if (!isAllowedAuthorityUrl(c.expectAllowUrl)) {
      row.ok = false
      row.issues.push('allow URL was rejected')
    }
    report.cases.push(row)
    if (!row.ok) report.failures.push(row)
    continue
  }

  if (c.id === 'boundary-car-not-care') {
    // regression: substring FP
    if (keywordMatches('care home fees', 'car')) {
      row.ok = false
      row.issues.push('car matched inside care')
    }
    if (!keywordMatches('faulty car warranty', 'car')) {
      row.ok = false
      row.issues.push('car missed on faulty car')
    }
    report.cases.push(row)
    if (!row.ok) report.failures.push(row)
    continue
  }

  const hits = retrieveAuthorityLocal(c.text, 5)
  const audit = auditAuthorityHits(hits)
  row.hitIds = hits.map((h) => h.id)
  row.hitCount = hits.length
  row.auditOk = audit.ok

  if (typeof c.expectMinHits === 'number' && hits.length < c.expectMinHits) {
    row.ok = false
    row.issues.push(`hits ${hits.length} < ${c.expectMinHits}`)
  }
  if (c.expectHitIdContains) {
    if (!hits.some((h) => h.id.includes(c.expectHitIdContains))) {
      row.ok = false
      row.issues.push(`no hit id containing ${c.expectHitIdContains}`)
    }
  }
  if (c.expectNotHitIdContains) {
    if (hits.some((h) => h.id.includes(c.expectNotHitIdContains))) {
      row.ok = false
      row.issues.push(`unexpected hit containing ${c.expectNotHitIdContains}`)
    }
  }
  if (typeof c.expectAuditOk === 'boolean' && audit.ok !== c.expectAuditOk) {
    row.ok = false
    row.issues.push(`audit ${audit.ok} ≠ ${c.expectAuditOk}`)
  }
  if (c.expectMatter) {
    const matter = suggestMatter(c.text)
    row.suggestedMatter = matter
    if (matter !== c.expectMatter) {
      row.ok = false
      row.issues.push(`matter ${matter} ≠ ${c.expectMatter}`)
    }
  }

  report.cases.push(row)
  if (!row.ok) report.failures.push(row)
}

const pass = report.cases.filter((c) => c.ok).length
report.summary = {
  total: report.cases.length,
  pass,
  fail: report.failures.length,
  passRate: report.cases.length ? pass / report.cases.length : 0,
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else if (!quiet) {
  for (const c of report.cases) {
    const mark = c.ok ? 'PASS' : 'FAIL'
    console.log(`${mark} ${c.id}${c.issues?.length ? ' — ' + c.issues.join('; ') : ''}`)
  }
  console.log(`\n${pass}/${report.cases.length} passed (fail=${report.failures.length})`)
}

if (report.failures.length) process.exit(1)
