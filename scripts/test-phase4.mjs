#!/usr/bin/env node
/**
 * Phase 4 test suite — lawyer-in-the-loop review + gold store + Phase 0–3 wiring.
 *
 * Usage:
 *   npm run test:phase4
 *   npm run test:phase4 -- --json
 *   npm run test:phase4 -- --quiet
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  ROOT,
  applyReviewToBrief,
  computeReviewSummary,
  extractGoldRows,
  fileContains,
  goldEditDistance,
  loadJson,
  mergeGoldRows,
  seedReviewFromBrief,
  setFieldMark,
  validateLawyerReviewShape,
} from './lib/phase4-harness.mjs'

const asJson = process.argv.includes('--json')
const quiet = process.argv.includes('--quiet')

const report = {
  at: new Date().toISOString(),
  suite: 'phase4',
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
      `\nPhase 4: ${passed}/${report.checks.length} passed` +
        (failed ? ` · ${failed} failed` : '') +
        (report.warnings.length ? ` · ${report.warnings.length} warnings` : ''),
    )
    for (const f of report.failures) console.log(`  ✗ ${f.name}: ${f.detail}`)
  }
  process.exit(failed ? 1 : 0)
}

const modulePath = path.join(ROOT, 'src/lib/lawyerLoop.ts')
const goldPath = path.join(ROOT, 'src/data/phase4GoldCorrections.json')
const briefPath = path.join(ROOT, 'src/data/phase0ImmigrationBriefs.json')

check('module:lawyerLoop.ts', fs.existsSync(modulePath), modulePath)
check('fixture:phase4GoldCorrections.json', fs.existsSync(goldPath), goldPath)
check('fixture:phase0ImmigrationBriefs.json', fs.existsSync(briefPath), briefPath)

if (report.failures.length) finish()

const gold = loadJson('src/data/phase4GoldCorrections.json')
const phase0 = loadJson('src/data/phase0ImmigrationBriefs.json')
const sampleBrief = phase0.briefs[0]

// ── A. Wiring into Phase 0–3 surfaces ──────────────────────────
section('A. Source wiring')

check(
  'wiring:notes_seeds_review',
  fileContains('src/components/LawyerNotes.tsx', [
    'seedReviewFromBrief',
    'applyReviewToBrief',
    'persistReviewAsGold',
    'LawyerReview',
    "audience === 'lawyer'",
  ]),
  'LawyerNotes should seed review only for lawyer audience',
)
check(
  'wiring:review_ui',
  fileContains('src/components/LawyerReview.tsx', ['accepted', 'edited', 'rejected', 'Edit distance']),
  'LawyerReview UI should expose accept/edit/reject',
)
check(
  'wiring:brief_json_includes_review',
  fileContains('src/lib/brief.ts', ['lawyer_review', 'SolicitorBriefWithReview']),
  'JSON download should be able to attach lawyer_review',
)
check(
  'wiring:phases_mentioned',
  fileContains('src/lib/lawyerLoop.ts', [
    'Phase 4',
    'Phase 0',
    'training/eval gold',
    'edit-distance',
  ]),
  'lawyerLoop should document Phase 4 moat + exit metric',
)
check(
  'wiring:lawyer_auth',
  fileContains('src/lib/lawyerAuth.ts', ['signUpLawyer', 'signInLawyer', 'signOutLawyer']) &&
    fileContains('src/components/LawyerLogin.tsx', ['Solicitor sign in', 'Solicitor sign up']) &&
    fileContains('src/App.tsx', ['lawyer-login', 'lawyer-portal', 'audience="client"']),
  'Solicitor login must gate portal; client notes stay audience=client',
)
check(
  'wiring:lawyer_portal',
  fileContains('src/components/LawyerPortal.tsx', ['audience="lawyer"', 'Handoff inbox', 'signOutLawyer']),
  'Lawyer portal should open notes as lawyer audience only',
)

// ── B. Seed from Phase 0 gold brief (has Phase 2 sources) ───────
section('B. Seed from Phase 0 brief')

{
  const review = seedReviewFromBrief(sampleBrief)
  const shapeErrors = validateLawyerReviewShape(review)
  check('seed:valid_shape', shapeErrors.length === 0, shapeErrors.join('; ') || 'ok')
  check(
    'seed:has_goal_and_issues',
    review.corrections.some((c) => c.kind === 'client_goal') &&
      review.corrections.some((c) => c.kind === 'issue'),
    `corrections=${review.corrections.length}`,
  )
  check(
    'seed:has_timeline_facts',
    review.corrections.some((c) => c.kind === 'timeline_event'),
    'timeline events become reviewable facts',
  )
  check(
    'seed:has_wiki_sources',
    review.corrections.some((c) => c.kind === 'candidate_source'),
    'Phase 2 candidate_sources become reviewable',
  )
  check(
    'seed:all_pending',
    review.summary.pending === review.summary.total && review.summary.edit_distance === 0,
    JSON.stringify(review.summary),
  )
}

// ── C. Accept / edit / reject → apply onto brief ───────────────
section('C. Marks + apply')

{
  let review = seedReviewFromBrief(sampleBrief)
  const issueId = sampleBrief.issues[0].id
  review = setFieldMark(review, 'client_goal', 'accepted')
  review = setFieldMark(review, `issue:${issueId}`, 'edited', {
    final_value: 'Challenge refusal — solicitor reframed pathway',
  })
  if (sampleBrief.issues[1]) {
    review = setFieldMark(review, `issue:${sampleBrief.issues[1].id}`, 'rejected')
  }
  if (sampleBrief.timeline[0]) {
    review = setFieldMark(review, `timeline:${sampleBrief.timeline[0].order}`, 'accepted')
  }

  check(
    'marks:edit_distance_between_0_1',
    review.summary.edit_distance > 0 && review.summary.edit_distance < 1,
    `edit_distance=${review.summary.edit_distance}`,
  )

  const applied = applyReviewToBrief(sampleBrief, review)
  check(
    'apply:goal_unchanged_when_accepted',
    applied.client_goal.stated === sampleBrief.client_goal.stated,
    applied.client_goal.stated,
  )
  check(
    'apply:edited_issue_label',
    applied.issues.some((i) => i.plain_label === 'Challenge refusal'),
    applied.issues.map((i) => i.plain_label).join(' | '),
  )
  if (sampleBrief.issues[1]) {
    check(
      'apply:rejected_issue_dropped',
      !applied.issues.some((i) => i.id === sampleBrief.issues[1].id),
      `remaining=${applied.issues.map((i) => i.id).join(',')}`,
    )
  }
  check(
    'apply:attaches_lawyer_review',
    applied.lawyer_review?.schema_version === 'c1.lawyer_review.v0',
    'lawyer_review on export',
  )
  check(
    'apply:phase0_schema_intact',
    applied.schema_version === 'c1.brief.v0' && Array.isArray(applied.issues),
    'Phase 0 contract preserved',
  )
}

// ── D. Gold store + fixture ────────────────────────────────────
section('D. Gold store')

{
  check(
    'gold:fixture_schema',
    gold.schema_version === 'c1.lawyer_gold.v0' && Array.isArray(gold.rows) && gold.rows.length >= 3,
    `${gold.rows?.length ?? 0} rows`,
  )
  const bad = (gold.rows || []).filter(
    (r) => !r.brief_id || !r.field_id || !['accepted', 'edited', 'rejected'].includes(r.mark),
  )
  check('gold:fixture_rows_valid', bad.length === 0, bad.length ? JSON.stringify(bad[0]) : 'ok')

  let review = seedReviewFromBrief(sampleBrief)
  review = setFieldMark(review, 'client_goal', 'edited', { final_value: 'Stay lawfully after refusal' })
  review = setFieldMark(review, `issue:${sampleBrief.issues[0].id}`, 'accepted')
  const rows = extractGoldRows(review)
  check('gold:extract_decided_only', rows.length === 2, `rows=${rows.length}`)
  const store = mergeGoldRows({ schema_version: 'c1.lawyer_gold.v0', updated_at: '', rows: [] }, rows)
  check('gold:merge_count', store.rows.length === 2, `store=${store.rows.length}`)
  const dist = goldEditDistance(store)
  check('gold:edit_distance', dist === 0.5, `distance=${dist}`)
}

// ── E. Summary helper ──────────────────────────────────────────
section('E. Summary helper')

{
  const s = computeReviewSummary([
    { mark: 'accepted' },
    { mark: 'accepted' },
    { mark: 'edited' },
    { mark: 'rejected' },
    { mark: 'pending' },
  ])
  check('summary:counts', s.accepted === 2 && s.edited === 1 && s.rejected === 1 && s.pending === 1, JSON.stringify(s))
  check('summary:distance_ignores_pending', s.edit_distance === 0.5, `d=${s.edit_distance}`)
}

// ── F. Auth gate helpers ───────────────────────────────────────
section('F. Auth gate')

{
  check(
    'auth:client_notes_no_default_lawyer',
    fileContains('src/components/LawyerNotes.tsx', ["audience = 'client'", 'isLawyer && review']),
    'Review panel must require lawyer audience',
  )
  check(
    'auth:signup_validation_exported',
    fileContains('src/lib/lawyerAuth.ts', ['validateLawyerSignup', 'at least 8 characters']),
    'Signup validation present',
  )
  check(
    'auth:inbox_module',
    fileContains('src/lib/lawyerInbox.ts', ['queueHandoff', 'c1.lawyer_inbox.v0', 'client_share']),
    'Handoff inbox for solicitor portal',
  )
}

finish()
