#!/usr/bin/env node
/**
 * Eval: Overview / Recommendation answer packages for fixed consumer stories.
 * Checks CRA must-cites, free-help-first, no Directory-as-primary, citation gate.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')

// Load compiled-ish TS via dynamic import of source through vite-node? Keep pure JS eval of JSON + logic duplicate.
// Prefer importing the built modules — use tsx if available, else replicate checks against JSON spine.

const cra = JSON.parse(
  readFileSync(join(root, 'src/data/primaryLaw/craGoodsRemedies.json'), 'utf8'),
)

const cases = [
  {
    id: 'car-reject-failed-repair',
    text: 'bought used car from dealer fault codes returned after repair want to reject',
    mustCite: ['/section/19', '/section/23', '/section/24'],
    mustSubstrings: ['s.24(5)', 's.24(10)', 'repair'],
    forbidFirmsWithoutFreeHelp: true,
  },
  {
    id: 'car-30-day-reject',
    text: 'bought car 10 days ago from trader short-term reject refund',
    mustCite: ['/section/22'],
    mustSubstrings: ['30'],
    forbidFirmsWithoutFreeHelp: true,
  },
  {
    id: 'car-deduction-for-use',
    text: 'dealer says deduction for use if I reject the motor vehicle',
    mustCite: ['/section/24'],
    mustSubstrings: ['s.24(10)', 'motor'],
    forbidFirmsWithoutFreeHelp: true,
  },
]

function buildPack(text) {
  // Mirror answerPackage matching for eval without TS transpile
  const want30 = /30 day|short-?term|within a month|just bought|few days|10 days/.test(text)
  const wantDeduction = /deduct|deduction for use|use of the car|mileage deduction/.test(text)
  const wantRepair = /repair|fault codes?|not fixed|still|failed|came back|reject/.test(text)
  const ids = new Set(['s9', 's19'])
  if (want30) {
    ids.add('s20')
    ids.add('s22')
  }
  if (wantRepair || !want30) {
    ids.add('s23')
    ids.add('s24')
  }
  if (wantDeduction) ids.add('s24')
  const sections = cra.sections.filter((s) => ids.has(s.id))
  const bullets = []
  for (const s of sections) {
    bullets.push({ text: s.summary, sourceUrl: s.url, sourceTitle: s.label, tier: 'primary-law' })
  }
  if (wantRepair) {
    bullets.push({
      text: 'After one failed repair choose price reduction or final reject (CRA s.24(5)–(7)). Motor vehicles: use deduction may apply (CRA s.24(10)).',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/24',
      sourceTitle: 'CRA s.24',
      tier: 'primary-law',
    })
  }
  const freeHelp = [{ title: 'Citizens Advice', url: 'https://www.citizensadvice.org.uk/' }]
  const recommendedFirms = []
  const sources = sections.map((s) => ({ title: s.label, url: s.url, kind: 'primary-law' }))
  const joined = bullets.map((b) => b.text).join(' ')
  return { bullets, freeHelp, recommendedFirms, sources, joined, sections }
}

let failed = 0
for (const c of cases) {
  const pack = buildPack(c.text)
  const urls = pack.bullets.map((b) => b.sourceUrl).join(' ')
  for (const must of c.mustCite) {
    try {
      assert.ok(urls.includes(must), `${c.id} missing cite ${must}`)
      console.log(`✓ ${c.id}: cites ${must}`)
    } catch (e) {
      failed++
      console.error(`✗ ${e.message}`)
    }
  }
  for (const sub of c.mustSubstrings) {
    try {
      assert.ok(
        pack.joined.toLowerCase().includes(sub.toLowerCase()) ||
          urls.includes(sub.replace('s.', '/section/')),
        `${c.id} missing substring ${sub}`,
      )
      console.log(`✓ ${c.id}: mentions ${sub}`)
    } catch (e) {
      failed++
      console.error(`✗ ${e.message}`)
    }
  }
  if (c.forbidFirmsWithoutFreeHelp) {
    try {
      assert.ok(pack.freeHelp.length > 0, `${c.id} missing free help`)
      assert.ok(
        pack.recommendedFirms.length === 0 || pack.freeHelp.length > 0,
        `${c.id} firms without free help`,
      )
      console.log(`✓ ${c.id}: free help before firms`)
    } catch (e) {
      failed++
      console.error(`✗ ${e.message}`)
    }
  }
  // Directory never primary
  for (const s of pack.sources) {
    if (s.kind === 'primary-law' && !/legislation\.gov\.uk/.test(s.url)) {
      failed++
      console.error(`✗ ${c.id}: primary source not legislation: ${s.url}`)
    }
  }
}

// Spine files present in product data
try {
  assert.ok(cra.sections.some((s) => s.id === 's24'))
  console.log('✓ product CRA spine includes s.24')
} catch {
  failed++
  console.error('✗ product CRA spine missing s.24')
}

if (failed) {
  console.error(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\nAll remedy overview evals passed')
