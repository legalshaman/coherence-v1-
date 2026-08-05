#!/usr/bin/env node
/**
 * Phase 1 audit: build health, immigration trial smoke, speed budgets.
 * Exit 0 = pass. Exit 1 = failures (print JSON report).
 *
 * Usage:
 *   node scripts/audit.mjs
 *   node scripts/audit.mjs --json
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const asJson = process.argv.includes('--json')

const report = {
  at: new Date().toISOString(),
  checks: [],
  failures: [],
  warnings: [],
  fixesSuggested: [],
}

function check(name, ok, detail, severity = 'fail') {
  report.checks.push({ name, ok, detail })
  if (!ok) {
    const row = { name, detail }
    if (severity === 'warn') report.warnings.push(row)
    else report.failures.push(row)
  }
}

// 1) Typecheck + build
{
  const r = spawnSync('npm', ['run', 'build'], { cwd: ROOT, encoding: 'utf8', shell: true })
  check('build', r.status === 0, r.status === 0 ? 'tsc + vite build ok' : (r.stderr || r.stdout).slice(-800))
}

// 2) Bundle size budget (dist JS) — main chunk vs lazy knowledge chunk
{
  const assets = path.join(ROOT, 'dist/assets')
  if (fs.existsSync(assets)) {
    const jsFiles = fs.readdirSync(assets).filter((f) => f.endsWith('.js'))
    const sizes = Object.fromEntries(
      jsFiles.map((f) => [f, fs.statSync(path.join(assets, f)).size]),
    )
    const totalKb = Math.round(Object.values(sizes).reduce((n, s) => n + s, 0) / 1024)
    const knowledgeChunk = jsFiles.find(
      (f) => f.includes('immigrationWiki') || f.includes('immigrationKnowledge'),
    )
    const mainChunk =
      jsFiles.find(
        (f) =>
          f.startsWith('index-') &&
          !f.includes('immigrationWiki') &&
          !f.includes('immigrationKnowledge'),
      ) || jsFiles.find((f) => f.startsWith('index-'))
    const mainKb = mainChunk ? Math.round(sizes[mainChunk] / 1024) : totalKb

    // Fail if main intake chunk is huge; total may include lazy knowledge (OK)
    check(
      'bundle_js_kb',
      mainKb <= 320,
      `main ${mainKb} KB · total ${totalKb} KB` +
        (knowledgeChunk ? ` · lazy ${Math.round(sizes[knowledgeChunk] / 1024)} KB` : ''),
      mainKb > 280 ? 'warn' : 'fail',
    )
    if (!knowledgeChunk) {
      report.fixesSuggested.push('Lazy-load immigrationWiki.json so it is not in the main chunk')
    }
    if (mainKb > 280) {
      report.fixesSuggested.push('Trim main intake chunk (code-split non-critical views)')
    }
  } else {
    check('bundle_js_kb', false, 'dist/assets missing (build failed?)')
  }
}

// 3) Required Phase 1 + Phase 0 files
{
  const required = [
    'src/App.tsx',
    'src/lib/causation.ts',
    'src/lib/llmQuestion.ts',
    'src/lib/frames.ts',
    'src/lib/persist.ts',
    'src/lib/brief.ts',
    'src/lib/briefSchema.ts',
    'src/lib/compliance.ts',
    'src/data/immigrationKnowledge.json',
    'src/data/immigrationWiki.json',
    'src/data/phase2WikiScenarios.json',
    'src/lib/wiki.ts',
    'wiki/immigration/WIKI.md',
    'wiki/immigration/_index.md',
    'wiki/immigration/_manifest.json',
    'wiki/immigration/CHANGELOG.md',
    'scripts/compile-immigration-wiki.mjs',
    'scripts/test-phase2.mjs',
    'scripts/lib/phase2-harness.mjs',
    'src/lib/coherence.ts',
    'scripts/test-phase3.mjs',
    'scripts/lib/phase3-harness.mjs',
    'src/lib/lawyerLoop.ts',
    'scripts/test-phase4.mjs',
    'scripts/lib/phase4-harness.mjs',
    'src/data/phase4GoldCorrections.json',
    'src/components/LawyerReview.tsx',
    'src/lib/lawyerAuth.ts',
    'src/lib/lawyerInbox.ts',
    'src/components/LawyerLogin.tsx',
    'src/components/LawyerPortal.tsx',
    'src/data/immigrationTrialScenarios.json',
    'src/data/phase0ImmigrationBriefs.json',
    '.env.example',
  ]
  for (const rel of required) {
    const ok = fs.existsSync(path.join(ROOT, rel))
    check(`file:${rel}`, ok, ok ? 'present' : 'missing')
  }
}

// 4) Immigration trial smoke (matter detection + knowledge hits)
{
  // Can't import TS directly — heuristic keywords + catalogue id overlap
  const scenarios = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src/data/immigrationTrialScenarios.json'), 'utf8'),
  )
  const catalogue = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src/data/immigrationKnowledge.json'), 'utf8'),
  )

  let passed = 0
  const misses = []
  for (const s of scenarios.scenarios) {
    const text = s.opener.toLowerCase()
    const looksImmigration =
      /ilr|visa|home office|deport|asylum|immigration|settled status|refusal|refused|adviser|humanitarian|detention|citizenship|right to work|spouse|graduate/.test(text)
    if (!looksImmigration) {
      misses.push(`${s.id}: opener not detected as immigration`)
      continue
    }
    // Knowledge hit: at least one expected hint id appears in catalogue OR keyword overlap
    const hints = s.expectKnowledgeHints || []
    const hit = hints.some((h) => catalogue.articles.some((a) => a.id.includes(h) || h.includes(a.id)))
    if (!hit && hints.length) {
      misses.push(`${s.id}: expected knowledge ids not in catalogue (${hints.join(', ')})`)
      continue
    }
    passed++
  }
  check(
    'immigration_trial_smoke',
    misses.length === 0,
    misses.length === 0
      ? `${passed}/${scenarios.scenarios.length} scenarios ok`
      : misses.slice(0, 5).join(' | '),
  )
}

// 4a) Phase 2 — delegate to dedicated test suite (wiki + Phase 1 integration)
{
  const r = spawnSync('node', ['scripts/test-phase2.mjs', '--quiet'], {
    cwd: ROOT,
    encoding: 'utf8',
    shell: false,
  })
  const detail = (r.stdout || r.stderr || '').trim().slice(-500) || `exit ${r.status}`
  check('phase2_test_suite', r.status === 0, detail)
  if (r.status !== 0) {
    report.fixesSuggested.push('Run npm run test:phase2 for the full Phase 2 report')
  }
}

// 4a2) Phase 3 — local coherence / constraint pass
{
  const r = spawnSync('node', ['scripts/test-phase3.mjs', '--quiet'], {
    cwd: ROOT,
    encoding: 'utf8',
    shell: false,
  })
  const detail = (r.stdout || r.stderr || '').trim().slice(-500) || `exit ${r.status}`
  check('phase3_test_suite', r.status === 0, detail)
  if (r.status !== 0) {
    report.fixesSuggested.push('Run npm run test:phase3 for the full Phase 3 report')
  }
}

// 4a3) Phase 4 — lawyer-in-the-loop review + gold
{
  const r = spawnSync('node', ['scripts/test-phase4.mjs', '--quiet'], {
    cwd: ROOT,
    encoding: 'utf8',
    shell: false,
  })
  const detail = (r.stdout || r.stderr || '').trim().slice(-500) || `exit ${r.status}`
  check('phase4_test_suite', r.status === 0, detail)
  if (r.status !== 0) {
    report.fixesSuggested.push('Run npm run test:phase4 for the full Phase 4 report')
  }
}

// 4b) Phase 0 gold briefs — schema shape + immigration exit count
{
  const REQUIRED = [
    'schema_version',
    'trial_domain',
    'brief_id',
    'created_at',
    'model_versions',
    'jurisdiction',
    'client',
    'client_goal',
    'timeline',
    'matter_summary_plain',
    'matter_type',
    'parties',
    'documents_mentioned',
    'issues',
    'open_questions',
    'clarifiers_asked',
    'signposts_shown_to_client',
    'conflicts_detected',
    'risk_and_safety',
    'handoff',
    'system_boundaries',
  ]
  const ROUTINGS = new Set(['standard', 'urgent_human', 'emergency_services_info'])
  const goldPath = path.join(ROOT, 'src/data/phase0ImmigrationBriefs.json')
  const gold = JSON.parse(fs.readFileSync(goldPath, 'utf8'))
  const briefs = gold.briefs || []
  check('phase0_gold_count', briefs.length >= 5, `${briefs.length} gold briefs (need ≥5)`)

  const shapeMisses = []
  let readyCount = 0
  let draftCount = 0
  for (const b of briefs) {
    for (const key of REQUIRED) {
      if (!(key in b)) shapeMisses.push(`${b.brief_id || '?'}: missing ${key}`)
    }
    if (b.schema_version !== 'c1.brief.v0') shapeMisses.push(`${b.brief_id}: bad schema_version`)
    if (b.trial_domain !== 'immigration') shapeMisses.push(`${b.brief_id}: trial_domain not immigration`)
    if (b.matter_type !== 'immigration') shapeMisses.push(`${b.brief_id}: matter_type not immigration`)
    if (!b.client_goal || typeof b.client_goal.stated !== 'string') {
      shapeMisses.push(`${b.brief_id}: client_goal.stated missing`)
    }
    if (!b.handoff || typeof b.handoff.ready_for_solicitor !== 'boolean') {
      shapeMisses.push(`${b.brief_id}: handoff.ready_for_solicitor missing`)
    }
    if (!b.risk_and_safety || !ROUTINGS.has(b.risk_and_safety.routing)) {
      shapeMisses.push(`${b.brief_id}: risk_and_safety.routing invalid`)
    }
    if (!Array.isArray(b.issues) || b.issues.length === 0) {
      shapeMisses.push(`${b.brief_id}: issues must be non-empty`)
    }
    if (b.handoff?.ready_for_solicitor) readyCount++
    else draftCount++
  }
  check(
    'phase0_gold_schema',
    shapeMisses.length === 0,
    shapeMisses.length === 0
      ? `${briefs.length} briefs valid (${readyCount} solicitor-ready, ${draftCount} draft)`
      : shapeMisses.slice(0, 6).join(' | '),
  )

  // Compliance strings present in source
  const compliance = fs.readFileSync(path.join(ROOT, 'src/lib/compliance.ts'), 'utf8')
  check(
    'phase0_compliance_copy',
    /SYSTEM_DISCLAIMER/.test(compliance) && /URGENT_HELP_COPY/.test(compliance),
    'disclaimer + urgent help copy exported',
  )

  const briefSrc = fs.readFileSync(path.join(ROOT, 'src/lib/brief.ts'), 'utf8')
  check(
    'phase0_json_export',
    /buildSolicitorBrief/.test(briefSrc) && /briefToJsonDownload/.test(briefSrc),
    'buildSolicitorBrief + briefToJsonDownload present',
  )

  const notesSrc = fs.readFileSync(path.join(ROOT, 'src/components/LawyerNotes.tsx'), 'utf8')
  check(
    'phase0_notes_json_ui',
    /downloadJson/.test(notesSrc) && /Download JSON/.test(notesSrc),
    'LawyerNotes exposes Download JSON',
  )
}

// 5) Speed smell: LLM effect should not depend on whole session object blindly
{
  const app = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')
  check(
    'llm_effect_deps',
    !/\[heuristicPrompt, session\]/.test(app),
    /\[heuristicPrompt, session\]/.test(app)
      ? 'App LLM effect depends on full session — causes extra OpenRouter calls'
      : 'LLM effect deps look scoped',
  )
  if (/\[heuristicPrompt, session\]/.test(app)) {
    report.fixesSuggested.push('Scope LLM enhance effect to prompt.id + answeredPromptIds length, not full session')
  }

  // Prefer lazy immigration wiki JSON (and legacy catalogue if still imported)
  const servicesSrc = fs.readFileSync(path.join(ROOT, 'src/lib/services.ts'), 'utf8')
  const wikiSrc = fs.readFileSync(path.join(ROOT, 'src/lib/wiki.ts'), 'utf8')
  const eagerImport =
    /import catalogue from ['"].*immigrationKnowledge/.test(servicesSrc) ||
    /import wiki from ['"].*immigrationWiki/.test(wikiSrc)
  check(
    'immigration_json_lazy',
    !eagerImport,
    eagerImport
      ? 'immigration wiki/knowledge JSON is statically imported (inflates main bundle)'
      : 'immigration wiki is lazy-loaded',
  )
  if (eagerImport) {
    report.fixesSuggested.push('Lazy-load immigrationWiki.json so it is not in the main chunk')
  }
}

// 6) OpenRouter env presence (no secret print)
{
  const envPath = path.join(ROOT, '.env')
  if (fs.existsSync(envPath)) {
    const env = fs.readFileSync(envPath, 'utf8')
    const hasKey = /^OPENROUTER_API_KEY=.+/m.test(env)
    check('openrouter_env', hasKey, hasKey ? 'OPENROUTER_API_KEY set' : 'OPENROUTER_API_KEY empty')
  } else {
    check('openrouter_env', false, '.env missing', 'warn')
  }
}

const ok = report.failures.length === 0
if (asJson) {
  console.log(JSON.stringify({ ok, ...report }, null, 2))
} else {
  console.log(`\nCoherence audit — ${ok ? 'PASS' : 'FAIL'} (${report.checks.length} checks)\n`)
  for (const c of report.checks) {
    console.log(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`)
  }
  if (report.warnings.length) {
    console.log('\nWarnings:')
    for (const w of report.warnings) console.log(`- ${w.name}: ${w.detail}`)
  }
  if (report.fixesSuggested.length) {
    console.log('\nSuggested fixes:')
    for (const f of report.fixesSuggested) console.log(`- ${f}`)
  }
  console.log('')
}

process.exit(ok ? 0 : 1)
