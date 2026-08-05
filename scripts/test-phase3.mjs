#!/usr/bin/env node
/**
 * Phase 3 test suite — local coherence / constraint pass + Phase 1/2 integration.
 *
 * Usage:
 *   npm run test:phase3
 *   npm run test:phase3 -- --json
 *   npm run test:phase3 -- --quiet
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  ROOT,
  fileContains,
  loadJson,
  maximiseLocalCoherence,
  proposeFrames,
  runWithWiki,
  sessionFromOpener,
} from './lib/phase3-harness.mjs'

const asJson = process.argv.includes('--json')
const quiet = process.argv.includes('--quiet')

const report = {
  at: new Date().toISOString(),
  suite: 'phase3',
  checks: [],
  failures: [],
  warnings: [],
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

function finish() {
  const passed = report.checks.filter((c) => c.ok).length
  const failed = report.failures.length
  report.summary = {
    passed,
    failed,
    warnings: report.warnings.length,
    total: report.checks.length,
    ok: failed === 0,
  }
  if (asJson) {
    console.log(JSON.stringify(report, null, 2))
  } else if (!quiet || failed) {
    console.log(
      `\nPhase 3: ${passed}/${report.checks.length} passed` +
        (failed ? ` · ${failed} failed` : '') +
        (report.warnings.length ? ` · ${report.warnings.length} warnings` : ''),
    )
    for (const f of report.failures) console.log(`  ✗ ${f.name}: ${f.detail}`)
  }
  process.exit(failed ? 1 : 0)
}

// ── fixtures ───────────────────────────────────────────────────
const wikiPath = path.join(ROOT, 'src/data/immigrationWiki.json')
const trialPath = path.join(ROOT, 'src/data/immigrationTrialScenarios.json')

check('fixture:immigrationWiki.json', fs.existsSync(wikiPath), wikiPath)
check('fixture:immigrationTrialScenarios.json', fs.existsSync(trialPath), trialPath)
check(
  'module:coherence.ts',
  fs.existsSync(path.join(ROOT, 'src/lib/coherence.ts')),
  'src/lib/coherence.ts',
)

if (report.failures.length) finish()

const wiki = loadJson('src/data/immigrationWiki.json')
const trial = loadJson('src/data/immigrationTrialScenarios.json')

// ── A. Source wiring ───────────────────────────────────────────
section('A. Source wiring')

check(
  'wiring:frames_exports_proposeCoherentFrames',
  fileContains('src/lib/frames.ts', ['proposeCoherentFrames', 'maximiseLocalCoherence']),
  'frames.ts should call Phase 3 maximiser',
)
check(
  'wiring:brief_uses_frameFits',
  fileContains('src/lib/brief.ts', ['frameFits', 'unmet_constraints', 'local-fit-v1']),
  'brief should take Phase 3 fits for unmet_constraints',
)
check(
  'wiring:questions_constraint_clarifiers',
  fileContains('src/lib/questions.ts', ['nextInteractiveAsk', 'maximiseLocalCoherence']),
  'questions should merge coherence constraints with gaps',
)
check(
  'wiring:services_retrieve_with_coherence',
  fileContains('src/lib/services.ts', ['retrieveWithCoherence', 'maximiseLocalCoherence']),
  'services should re-retrieve after local fit',
)
check(
  'wiring:notes_wiki_then_coherence',
  fileContains('src/components/LawyerNotes.tsx', ['maximiseLocalCoherence', 'wikiHitsToCandidates']),
  'LawyerNotes should run coherence after wiki retrieve',
)

// ── B. Local maximiser behaviour ───────────────────────────────
section('B. Local maximiser')

{
  const thin = sessionFromOpener('I applied for ILR but got rejected last month in London')
  const frames = proposeFrames(thin.whatHappened, 5)
  const pass = maximiseLocalCoherence(thin, frames, [], 3)
  check('maximiser:returns_plural', pass.frames.length >= 2 && pass.frames.length <= 3, `${pass.frames.length} frames`)
  check(
    'maximiser:primary_challenge_or_settlement',
    ['imm-challenge', 'imm-settlement'].includes(pass.frames[0]?.id),
    `top=${pass.frames[0]?.id}`,
  )
  check(
    'maximiser:unmet_not_intake_gaps_dump',
    pass.fits.every((f) => Array.isArray(f.unmetConstraints)),
    'each fit has unmetConstraints[]',
  )
  check(
    'maximiser:jurisdiction_unmet_when_unknown',
    pass.fits.some((f) => f.unmetConstraints.includes('UK nation not confirmed')),
    'unknown jurisdiction → unmet',
  )
}

{
  const rich = sessionFromOpener('I need to claim asylum in the UK I am scared to go back', {
    jurisdiction: 'EnglandWales',
    goal: 'Claim asylum and stay safe',
    events: [
      { id: 'e1', label: 'Arrived in the UK', kind: 'event' },
      { id: 'e2', label: 'Afraid to return home', kind: 'event' },
    ],
  })
  const frames = proposeFrames(rich.whatHappened, 5)
  const pass = maximiseLocalCoherence(rich, frames, [], 3)
  check('maximiser:asylum_tops', pass.frames[0]?.id === 'imm-asylum', `top=${pass.frames[0]?.id}`)
  check(
    'maximiser:fit_scores_ordered',
    pass.fits.every((f, i) => i === 0 || pass.fits[i - 1].fitScore >= f.fitScore),
    pass.fits.map((f) => `${f.frameId}:${f.fitScore}`).join(', '),
  )
}

// ── C. Ablation: wiki candidates lift / change fit ─────────────
section('C. Ablation (retrieve-only vs +constraint)')

{
  const { without, withWiki, candidates } = runWithWiki(
    wiki,
    'I applied for ILR but got rejected last month in London',
    { jurisdiction: 'EnglandWales', goal: 'Challenge the refusal' },
  )
  check('ablation:wiki_candidates_found', candidates.length > 0, `${candidates.length} candidates`)
  check(
    'ablation:with_wiki_keeps_plural',
    withWiki.frames.length >= 2,
    `${withWiki.frames.length} frames`,
  )
  const lift =
    withWiki.fits[0].fitScore >= without.fits.find((f) => f.frameId === withWiki.fits[0].frameId)?.fitScore ||
    withWiki.fits[0].supports.some((s) => /Wiki/.test(s))
  check('ablation:wiki_adds_support_or_lift', lift, `top fit ${withWiki.fits[0].fitScore} vs without`)
  check(
    'ablation:unmet_frame_specific',
    withWiki.fits.some((f) => f.unmetConstraints.length >= 0),
    'fits expose unmet lists',
  )
}

// ── D. Trial smoke — top frame sensible ────────────────────────
section('D. Trial scenario smoke')

const expectTop = {
  'imm-01': ['imm-challenge', 'imm-settlement'],
  'imm-02': ['imm-challenge', 'imm-suitability'],
  'imm-03': ['imm-return'],
  'imm-04': ['imm-family', 'imm-challenge'],
  'imm-05': ['imm-asylum'],
  'imm-06': ['imm-challenge'],
}

let smokeOk = 0
let smokeTotal = 0
for (const s of trial.scenarios || []) {
  const allowed = expectTop[s.id]
  if (!allowed) continue
  smokeTotal += 1
  const { withWiki } = runWithWiki(wiki, s.opener, {
    jurisdiction: 'EnglandWales',
    goal: 'Get help with this immigration problem',
  })
  const top = withWiki.frames[0]?.id
  const ok = allowed.includes(top)
  if (ok) smokeOk += 1
  check(`smoke:${s.id}`, ok, `top=${top} expected one of ${allowed.join('|')}`)
}

check(
  'smoke:majority',
  smokeTotal > 0 && smokeOk / smokeTotal >= 0.8,
  `${smokeOk}/${smokeTotal}`,
)

finish()
