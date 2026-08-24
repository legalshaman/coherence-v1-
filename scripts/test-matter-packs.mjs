#!/usr/bin/env node
/**
 * T3 UK matter-pack / taxonomy golden set.
 *
 * Usage:
 *   npm run test:matter-packs
 *
 * Exit 0 = all golden cases pass (matter/pack/L2/top frame).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const asJson = process.argv.includes('--json')
const quiet = process.argv.includes('--quiet')

const { classifyUkTaxonomy } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/ukTaxonomy.ts')).href
)

const fixtures = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests/fixtures/matter-packs.json'), 'utf8'),
)

const report = {
  at: new Date().toISOString(),
  suite: 'matter-packs',
  cases: [],
  failures: [],
  summary: {},
}

for (const c of fixtures.cases) {
  const tax = classifyUkTaxonomy(c.text)
  const matter = tax?.matterType || 'unknown'
  const pack = tax?.packId || ''
  const l2 = tax?.l2 || ''
  const frameIds = tax?.frameIds || []
  const top = frameIds[0] || ''

  const row = {
    id: c.id,
    matter,
    pack,
    l2,
    topFrame: top,
    frames: frameIds,
    confidence: tax?.confidence ?? 0,
    ok: true,
    issues: [],
  }

  if (matter !== c.expectedMatter) {
    row.ok = false
    row.issues.push(`matter ${matter} ≠ ${c.expectedMatter}`)
  }
  for (const bad of c.forbiddenMatters || []) {
    if (matter === bad) {
      row.ok = false
      row.issues.push(`forbidden matter ${bad}`)
    }
  }
  if (c.expectedPack && pack !== c.expectedPack) {
    row.ok = false
    row.issues.push(`pack ${pack || 'none'} ≠ ${c.expectedPack}`)
  }
  if (c.expectedL2 && l2 !== c.expectedL2) {
    row.ok = false
    row.issues.push(`l2 ${l2 || 'none'} ≠ ${c.expectedL2}`)
  }
  if (c.expectedTopFrame && top !== c.expectedTopFrame) {
    row.ok = false
    row.issues.push(`top frame ${top || 'none'} ≠ ${c.expectedTopFrame}`)
  }
  if (c.preferFrameOver && c.expectedTopFrame) {
    const preferIdx = frameIds.indexOf(c.expectedTopFrame)
    const otherIdx = frameIds.indexOf(c.preferFrameOver)
    if (preferIdx < 0 || (otherIdx >= 0 && preferIdx > otherIdx)) {
      row.ok = false
      row.issues.push(`${c.expectedTopFrame} should rank above ${c.preferFrameOver}`)
    }
  }
  if (!tax || tax.confidence < 0.8) {
    row.ok = false
    row.issues.push(`weak/missing taxonomy hit (conf=${tax?.confidence ?? 0})`)
  }

  report.cases.push(row)
  if (!row.ok) {
    report.failures.push({ id: c.id, detail: row.issues.join('; ') })
  }

  if (!quiet && !asJson) {
    console.log(
      `${row.ok ? '✓' : '✗'} ${c.id}: matter=${matter} pack=${pack} top=${top} conf=${row.confidence}`,
    )
    if (!row.ok) console.log(`    ${row.issues.join('; ')}`)
  }
}

const pass = report.failures.length === 0
report.summary = {
  n: fixtures.cases.length,
  passCount: report.cases.filter((r) => r.ok).length,
  pass,
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else if (!quiet) {
  console.log('\n── summary ──')
  console.log(`${report.summary.passCount}/${report.summary.n} golden cases`)
  console.log(pass ? '\nPASS' : `\nFAIL (${report.failures.length})`)
}

process.exit(pass ? 0 : 1)
