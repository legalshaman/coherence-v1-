#!/usr/bin/env node
/**
 * T2 employee vs employer role regression.
 *
 * Usage:
 *   npm run test:employment-role
 *   npm run test:employment-role -- --json
 *
 * Exit 0 = pass. Exit 1 if accuracy < 90% or any expected employee tagged employer.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const asJson = process.argv.includes('--json')
const quiet = process.argv.includes('--quiet')

const modUrl = pathToFileURL(path.join(ROOT, 'src/lib/searchContext.ts')).href
const { inferUserRole, needsEmploymentRoleClarify, sessionForRoleTest } = await import(modUrl)

const fixturePath = path.join(ROOT, 'tests/fixtures/employment-role.json')
const fixtures = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))

const report = {
  at: new Date().toISOString(),
  suite: 'employment-role',
  cases: [],
  failures: [],
  summary: {},
}

let okCount = 0
let flippedEmployeeToEmployer = 0

for (const c of fixtures.cases) {
  const session = sessionForRoleTest(c.text, {
    parties: c.parties,
    matterType: c.matterType,
    confirmedUserRole: c.confirmedUserRole,
  })
  const actual = inferUserRole(session)
  const clarify = needsEmploymentRoleClarify(session)
  const ok = actual === c.expected
  if (ok) okCount += 1
  if (c.expected === 'employee' && actual === 'employer') flippedEmployeeToEmployer += 1

  if (c.expectClarify && !clarify) {
    report.failures.push({ id: c.id, detail: 'expected needsEmploymentRoleClarify=true' })
  }

  report.cases.push({
    id: c.id,
    expected: c.expected,
    actual,
    clarify,
    ok,
  })

  if (!ok) {
    report.failures.push({ id: c.id, detail: `expected ${c.expected}, got ${actual}` })
  }

  if (!quiet && !asJson) {
    console.log(`${ok ? '✓' : '✗'} ${c.id}: ${actual}${clarify ? ' [clarify]' : ''}`)
  }
}

const n = fixtures.cases.length
const accuracy = n ? okCount / n : 0
const threshold = fixtures.meta?.accuracy_threshold ?? 0.9

report.summary = {
  n,
  okCount,
  accuracy: Number(accuracy.toFixed(4)),
  threshold,
  flippedEmployeeToEmployer,
}

if (accuracy < threshold) {
  report.failures.push({
    id: '_threshold',
    detail: `accuracy ${accuracy.toFixed(3)} < ${threshold}`,
  })
}
if (flippedEmployeeToEmployer > 0) {
  report.failures.push({
    id: '_flip',
    detail: `${flippedEmployeeToEmployer} employee opener(s) tagged employer`,
  })
}

const pass = report.failures.length === 0
report.summary.pass = pass

if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else if (!quiet) {
  console.log('\n── summary ──')
  console.log(`accuracy ${okCount}/${n} = ${(accuracy * 100).toFixed(1)}% (need ≥${threshold * 100}%)`)
  console.log(`employee→employer flips: ${flippedEmployeeToEmployer}`)
  console.log(pass ? '\nPASS' : `\nFAIL (${report.failures.length})`)
  if (!pass) {
    for (const f of report.failures) console.log(`  - ${f.id}: ${f.detail}`)
  }
}

process.exit(pass ? 0 : 1)
