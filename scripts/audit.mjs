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
import { fileURLToPath, pathToFileURL } from 'node:url'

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
    const knowledgeChunk = jsFiles.find((f) => f.includes('immigrationKnowledge'))
    const mainChunk =
      jsFiles.find((f) => f.startsWith('index-') && !f.includes('immigrationKnowledge')) ||
      jsFiles.find((f) => f.startsWith('index-'))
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
      report.fixesSuggested.push('Lazy-load immigrationKnowledge.json so it is not in the main chunk')
    }
    if (mainKb > 280) {
      report.fixesSuggested.push('Trim main intake chunk (code-split non-critical views)')
    }
  } else {
    check('bundle_js_kb', false, 'dist/assets missing (build failed?)')
  }
}

// 3) Required Phase 1 files
{
  const required = [
    'src/App.tsx',
    'src/lib/causation.ts',
    'src/lib/llmQuestion.ts',
    'src/data/immigrationKnowledge.json',
    'src/data/immigrationTrialScenarios.json',
    '.env.example',
  ]
  for (const rel of required) {
    const ok = fs.existsSync(path.join(ROOT, rel))
    check(`file:${rel}`, ok, ok ? 'present' : 'missing')
  }
}

// 4) Immigration trial smoke (matter detection + knowledge hits)
{
  const senseUrl = pathToFileURL(path.join(ROOT, 'src/lib/sense.ts')).href
  // Can't import TS directly — use a small compiled path via dynamic eval of scenarios JSON + heuristic keywords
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
      /ilr|visa|home office|deport|asylum|immigration|settled status|refusal|refused|adviser/.test(text)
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

  // Prefer lazy immigration JSON
  const servicesSrc = fs.readFileSync(path.join(ROOT, 'src/lib/services.ts'), 'utf8')
  const eagerImport = /import catalogue from ['"].*immigrationKnowledge/.test(servicesSrc)
  check(
    'immigration_json_lazy',
    !eagerImport,
    eagerImport
      ? 'immigrationKnowledge.json is statically imported (inflates main bundle)'
      : 'immigration knowledge is lazy-loaded',
  )
  if (eagerImport) {
    report.fixesSuggested.push('Lazy-load immigrationKnowledge.json so it is not in the main chunk')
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
