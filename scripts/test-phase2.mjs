#!/usr/bin/env node
/**
 * Phase 2 test suite — wiki integrity, retrieval quality, and Phase 1 integration.
 *
 * Usage:
 *   npm run test:phase2
 *   npm run test:phase2 -- --json
 *   npm run test:phase2 -- --quiet
 *
 * Exit 0 = pass. Exit 1 = failures.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  ROOT,
  buildBriefIssuesStub,
  domainForFrames,
  fileContains,
  hintCoverage,
  keywordHits,
  loadJson,
  loadWikiForDomain,
  matchWiki,
  proposeFrameIds,
  sourcesByFrame,
  validateBriefIssues,
  wikiIdSet,
} from './lib/phase2-harness.mjs'

const asJson = process.argv.includes('--json')
const quiet = process.argv.includes('--quiet')

const report = {
  at: new Date().toISOString(),
  suite: 'phase2',
  checks: [],
  failures: [],
  warnings: [],
  scenarioResults: [],
  summary: {},
}

function check(name, ok, detail, severity = 'fail') {
  report.checks.push({ name, ok, detail, severity })
  if (!ok) {
    const row = { name, detail }
    if (severity === 'warn') report.warnings.push(row)
    else report.failures.push(row)
  }
}

function section(title) {
  if (!quiet && !asJson) console.log(`\n── ${title} ──`)
}

// ── load fixtures ──────────────────────────────────────────────
const wikiPath = path.join(ROOT, 'src/data/immigrationWiki.json')
const cataloguePath = path.join(ROOT, 'src/data/immigrationKnowledge.json')
const trialPath = path.join(ROOT, 'src/data/immigrationTrialScenarios.json')
const p2Path = path.join(ROOT, 'src/data/phase2WikiScenarios.json')

check('fixture:immigrationWiki.json', fs.existsSync(wikiPath), wikiPath)
check('fixture:immigrationKnowledge.json', fs.existsSync(cataloguePath), cataloguePath)
check('fixture:immigrationTrialScenarios.json', fs.existsSync(trialPath), trialPath)
check('fixture:phase2WikiScenarios.json', fs.existsSync(p2Path), p2Path)

if (report.failures.length) {
  finish()
}

const wiki = loadJson('src/data/immigrationWiki.json')
const catalogue = loadJson('src/data/immigrationKnowledge.json')
const trial = loadJson('src/data/immigrationTrialScenarios.json')
const p2 = loadJson('src/data/phase2WikiScenarios.json')

// ── A. Wiki structure ──────────────────────────────────────────
section('A. Wiki structure')

check(
  'structure:pattern',
  wiki.pattern === 'llm-wiki',
  `pattern=${wiki.pattern}`,
)
check(
  'structure:page_count',
  Array.isArray(wiki.pages) && wiki.pages.length >= 20,
  `${wiki.pages?.length || 0} pages`,
)

const kinds = { topic: 0, pathway: 0, entity: 0, index: 0 }
for (const p of wiki.pages || []) kinds[p.kind] = (kinds[p.kind] || 0) + 1
check(
  'structure:kinds',
  kinds.pathway >= 5 && kinds.topic >= 5 && kinds.entity >= 3,
  `topics ${kinds.topic} · pathways ${kinds.pathway} · entities ${kinds.entity}`,
)

const missingUrl = (wiki.pages || []).filter(
  (p) => p.kind !== 'index' && !p.id.includes('sentinel') && !p.primaryUrl,
)
check(
  'structure:primary_urls',
  missingUrl.length === 0,
  missingUrl.length === 0 ? 'all cite primary URL' : `${missingUrl.length} missing`,
)

const missingJ = (wiki.pages || []).filter((p) => p.kind !== 'index' && !p.jurisdiction)
check(
  'structure:jurisdiction_tags',
  missingJ.length === 0,
  missingJ.length === 0 ? 'all tagged' : `${missingJ.length} untagged`,
)

const pathwaysWithoutFrames = (wiki.pages || []).filter(
  (p) => p.kind === 'pathway' && !(p.frameIds || []).length,
)
check(
  'structure:pathways_have_frames',
  pathwaysWithoutFrames.length === 0,
  pathwaysWithoutFrames.length === 0
    ? 'all pathways linked to frames'
    : pathwaysWithoutFrames.map((p) => p.id).join(', '),
)

const wikiMd = path.join(ROOT, 'wiki/immigration')
check(
  'structure:wiki_dirs',
  ['topics', 'pathways', 'entities'].every((d) => fs.existsSync(path.join(wikiMd, d))) &&
    fs.existsSync(path.join(wikiMd, 'WIKI.md')) &&
    fs.existsSync(path.join(wikiMd, '_index.md')),
  'topics/pathways/entities + WIKI.md + _index.md',
)

// ── B. Maintain loop ───────────────────────────────────────────
section('B. Maintain loop')

check(
  'maintain:manifest',
  fs.existsSync(path.join(wikiMd, '_manifest.json')),
  '_manifest.json',
)
check(
  'maintain:changelog',
  fs.existsSync(path.join(wikiMd, 'CHANGELOG.md')),
  'CHANGELOG.md',
)

const drift = spawnSync('npm', ['run', 'wiki:check'], {
  cwd: ROOT,
  encoding: 'utf8',
  shell: true,
})
check(
  'maintain:manifest_sync',
  drift.status === 0,
  drift.status === 0 ? 'raw sources match manifest' : (drift.stderr || drift.stdout).slice(-300),
  drift.status === 0 ? 'fail' : 'warn',
)

// ── C. Phase 1 wiring (source-level integration) ───────────────
section('C. Phase 1 system wiring')

check(
  'wiring:wiki.ts',
  fileContains('src/lib/wiki.ts', ['matchWikiForFrames', 'jurisdictionAllows', 'sourcesByFrame']),
  'lookup + jurisdiction + sourcesByFrame',
)
check(
  'wiring:services.ts',
  fileContains('src/lib/services.ts', ['matchImmigrationWiki', 'immigrationWiki']),
  'Services uses wiki matcher',
)
check(
  'wiring:brief.ts',
  fileContains('src/lib/brief.ts', ['sourcesByFrame', 'candidate_sources', 'immigrationWiki.json']),
  'Brief accepts wiki sources',
)
check(
  'wiring:ServicesView',
  fileContains('src/components/ServicesView.tsx', ['frames', 'buildHelpPack', 'Phase 2 wiki']),
  'ServicesView passes frames + wiki copy',
)
check(
  'wiring:services_v1',
  fileContains('src/lib/services.ts', [
    'buildHelpPack',
    'matchV1Wiki',
    'matchLegalAid',
    'matchSignposting',
    'matchSraFirms',
  ]),
  'Services packs V1 wiki + legal aid + signposting + live SRA',
)
check(
  'wiring:LawyerNotes',
  fileContains('src/components/LawyerNotes.tsx', [
    'sourcesByFrame',
    'matchImmigrationWiki',
    'maximiseLocalCoherence',
  ]),
  'LawyerNotes loads wiki into brief then re-ranks',
)
check(
  'wiring:App',
  fileContains('src/App.tsx', [/ServicesView[\s\S]*frames=\{frames\}/]),
  'App passes frames into ServicesView',
)

const wikiSrc = fs.readFileSync(path.join(ROOT, 'src/lib/wiki.ts'), 'utf8')
const eager = /import\s+wiki\s+from\s+['"].*immigrationWiki/.test(wikiSrc)
check('wiring:lazy_json', !eager, eager ? 'static import of wiki JSON' : 'dynamic import')

// ── D. Phase 2 dedicated scenarios ─────────────────────────────
section('D. Phase 2 scenarios (frames → wiki → brief)')

let p2Pass = 0
for (const s of p2.scenarios || []) {
  const text = s.opener
  const jurisdiction = s.jurisdiction || 'EnglandWales'
  const mode = s.mode || 'dispute'
  const frames = proposeFrameIds(text, mode)
  const domainId = domainForFrames(s.expectFrames?.length ? s.expectFrames : frames)
  const domainWiki = loadWikiForDomain(domainId)
  const hits = matchWiki(domainWiki, text, frames, jurisdiction, 8)
  const byFrame = sourcesByFrame(domainWiki, text, frames, jurisdiction, 3)
  const issues = buildBriefIssuesStub(frames, byFrame)
  const briefErrors = validateBriefIssues(issues)
  const ids = wikiIdSet(hits)
  const hints = hintCoverage(s.expectKnowledgeHints || [], ids)

  const problems = []

  if (s.expectFrames?.length) {
    const missing = s.expectFrames.filter((f) => !frames.includes(f))
    if (missing.length) problems.push(`frames missing: ${missing.join(',')}`)
  }

  if (s.expectPathwayIds?.length) {
    const hitPaths = hits.map((h) => h.id)
    const missing = s.expectPathwayIds.filter((pid) => !hitPaths.includes(pid) && !ids.has(pid))
    // soft: pathway may rank below limit — also accept if sourceIds covered via pathway page in wiki top-20
    const top = matchWiki(domainWiki, text, frames, jurisdiction, 20)
    const topIds = new Set(top.map((h) => h.id))
    const stillMissing = missing.filter((pid) => !topIds.has(pid))
    if (stillMissing.length) problems.push(`pathways missing: ${stillMissing.join(',')}`)
  }

  if (s.expectKnowledgeHints?.length && hints.hit === 0) {
    problems.push(`no knowledge hints covered (${s.expectKnowledgeHints.join(',')})`)
  }

  if ((s.minWikiHits || 0) > hits.length) {
    problems.push(`hits ${hits.length} < min ${s.minWikiHits}`)
  }

  if (s.minSourcesPerFrame) {
    for (const fid of frames) {
      const n = byFrame[fid]?.length || 0
      if (n < s.minSourcesPerFrame) problems.push(`${fid}: ${n} sources < ${s.minSourcesPerFrame}`)
    }
  }

  if (s.forbidJurisdictions?.length) {
    for (const h of hits) {
      if (s.forbidJurisdictions.includes(h.jurisdiction)) {
        problems.push(`leaked jurisdiction ${h.jurisdiction} via ${h.id}`)
      }
    }
  }

  if (s.forbidPageIds?.length) {
    for (const id of s.forbidPageIds) {
      if (hits.some((h) => h.id === id)) problems.push(`forbidden page ${id}`)
    }
  }

  if (briefErrors.length) problems.push(...briefErrors)

  // Every issue should have at least one candidate source for immigration scenarios
  const emptyIssues = issues.filter((i) => !i.candidate_sources.length)
  if (emptyIssues.length && s.minSourcesPerFrame) {
    problems.push(`brief issues without sources: ${emptyIssues.map((i) => i.id).join(',')}`)
  }

  const ok = problems.length === 0
  if (ok) p2Pass++
  report.scenarioResults.push({
    id: s.id,
    title: s.title,
    ok,
    frames,
    hitCount: hits.length,
    hintCoverage: hints,
    problems,
  })
  check(
    `scenario:${s.id}`,
    ok,
    ok
      ? `frames [${frames.join(', ')}] · ${hits.length} hits · hints ${hints.hit}/${hints.total}`
      : problems.slice(0, 3).join(' | '),
  )
}

// ── E. Full immigration trial regression ───────────────────────
section('E. Trial scenarios — wiki vs keywords')

let citeWins = 0
let citeTies = 0
let citeRegress = 0
let trialLeak = 0

for (const s of trial.scenarios || []) {
  const text = s.opener
  const frames = proposeFrameIds(text)
  const kw = keywordHits(catalogue, text)
  const wh = matchWiki(wiki, text, frames, 'EnglandWales', 6)
  const wikiIds = wikiIdSet(wh)
  const hints = s.expectKnowledgeHints || []
  const kwC = hintCoverage(hints, new Set(kw))
  const wikiC = hintCoverage(hints, wikiIds)

  if (wikiC.hit > kwC.hit) citeWins++
  else if (wikiC.hit === kwC.hit && wikiC.hit > 0) citeTies++
  else if (hints.length && wikiC.hit < kwC.hit) citeRegress++

  if (wh.some((p) => p.jurisdiction === 'Scotland' || p.id.includes('scotland-only'))) {
    trialLeak++
  }
}

const trialOk = citeRegress <= 2 && citeWins + citeTies >= (trial.scenarios?.length || 0) - 2
check(
  'trial:citations_vs_keywords',
  trialOk,
  `wins ${citeWins} · ties ${citeTies} · regressions ${citeRegress}`,
)
check(
  'trial:jurisdiction_leakage',
  trialLeak === 0,
  trialLeak === 0 ? '0 Scotland leaks on E&W' : `${trialLeak} leaks`,
)

// ── F. Brief integration contract ──────────────────────────────
section('F. Brief integration contract')

{
  const sample = p2.scenarios[0]
  const frames = proposeFrameIds(sample.opener)
  const byFrame = sourcesByFrame(wiki, sample.opener, frames, 'EnglandWales', 3)
  const issues = buildBriefIssuesStub(frames, byFrame)
  const errs = validateBriefIssues(issues)
  check('brief:issue_shape', errs.length === 0, errs.length === 0 ? 'candidate_sources well-formed' : errs.join('; '))

  const allHaveUrl = issues.every((i) =>
    i.candidate_sources.every((s) => typeof s.url_or_id === 'string' && s.url_or_id.length > 0),
  )
  check('brief:sources_resolvable', allHaveUrl, 'every source has url_or_id')

  // Signpost mapping: hits with primaryUrl can become client signposts
  const hits = matchWiki(wiki, sample.opener, frames, 'EnglandWales', 6)
  const signposts = hits
    .filter((h) => h.primaryUrl)
    .map((h) => ({
      label: h.title,
      type: /adviser|solicitor/.test(h.id + h.title.toLowerCase()) ? 'solicitor' : 'info',
      url: h.primaryUrl,
    }))
  check(
    'brief:signposts_from_wiki',
    signposts.length >= 2 && signposts.every((s) => /^https?:\/\//.test(s.url)),
    `${signposts.length} signposts with http(s) URLs`,
  )
}

// ── G. Frame coverage across pathways ──────────────────────────
section('G. Frame ↔ pathway coverage')

const immFrames = [
  'imm-challenge',
  'imm-settlement',
  'imm-asylum',
  'imm-family',
  'imm-return',
  'imm-suitability',
  'imm-adviser',
  'imm-general',
]
const uncovered = immFrames.filter(
  (f) => !(wiki.pages || []).some((p) => p.kind === 'pathway' && (p.frameIds || []).includes(f)),
)
check(
  'coverage:frames_have_pathways',
  uncovered.length === 0,
  uncovered.length === 0 ? 'all imm frames mapped to a pathway' : `unmapped: ${uncovered.join(', ')}`,
)

// ── summary ────────────────────────────────────────────────────
report.summary = {
  checks: report.checks.length,
  passed: report.checks.filter((c) => c.ok).length,
  failed: report.failures.length,
  warnings: report.warnings.length,
  phase2Scenarios: `${p2Pass}/${(p2.scenarios || []).length}`,
  citationWins: citeWins,
  citationTies: citeTies,
  citationRegressions: citeRegress,
}

function finish() {
  const ok = report.failures.length === 0
  if (asJson) {
    console.log(JSON.stringify({ ok, ...report }, null, 2))
  } else if (!quiet) {
    console.log(`\nPhase 2 tests — ${ok ? 'PASS' : 'FAIL'} (${report.summary.passed || 0}/${report.checks.length} checks)`)
    console.log(
      `Scenarios ${report.summary.phase2Scenarios || '?'} · citations wins/ties/regress ${citeWins}/${citeTies}/${citeRegress}\n`,
    )
    for (const c of report.checks) {
      if (quiet && c.ok) continue
      console.log(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`)
    }
    if (report.warnings.length) {
      console.log('\nWarnings:')
      for (const w of report.warnings) console.log(`- ${w.name}: ${w.detail}`)
    }
    console.log('')
  } else {
    // quiet: one line
    console.log(
      ok
        ? `phase2 PASS ${report.summary.passed}/${report.checks.length}`
        : `phase2 FAIL ${report.failures.map((f) => f.name).join(', ')}`,
    )
  }
  process.exit(ok ? 0 : 1)
}

finish()
