/**
 * Master/subagent eval — consistent topic/pack gates.
 *
 * Usage:
 *   node scripts/eval-agents.mjs
 *   node scripts/eval-agents.mjs --answer-only
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { masterOrchestrate } from './lib/master-orchestrate.mjs'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(__dir, '../src/data/eval/agent-fixtures.json')
const answerOnly = process.argv.includes('--answer-only')

const data = JSON.parse(fs.readFileSync(FIXTURES, 'utf8'))
let failed = 0

function check(name, ok, detail) {
  console.log(`${ok ? '✓' : '✗'} ${name}: ${detail}`)
  if (!ok) failed += 1
}

console.log('\nMaster agent eval\n')

for (const fix of data.fixtures || []) {
  if (answerOnly && fix.mode === 'intake') continue

  console.log(`\n── ${fix.id} (${fix.mode}) ──`)
  const result = await masterOrchestrate({
    latestText: fix.query,
    session: fix.priorSession || {},
    mode: fix.mode || 'answer',
    fixtureId: fix.id,
    maxAnswerRetries: 2,
  })

  const exp = fix.expect || {}
  check(
    `${fix.id}/finalOk`,
    result.finalOk,
    result.finalOk ? 'ok' : (result.finalCritique?.errors || []).join('; '),
  )
  check(
    `${fix.id}/topic`,
    result.classify?.topicId === exp.topicId,
    `${result.classify?.topicId} (want ${exp.topicId})`,
  )
  check(
    `${fix.id}/matter`,
    result.classify?.matterType === exp.matterType,
    `${result.classify?.matterType} (want ${exp.matterType})`,
  )
  check(
    `${fix.id}/pack`,
    result.answerPackage?.matchedTopicId === exp.packId,
    `${result.answerPackage?.matchedTopicId} (want ${exp.packId})`,
  )

  for (const bad of exp.forbiddenPackIds || []) {
    check(
      `${fix.id}/not_pack_${bad}`,
      result.answerPackage?.matchedTopicId !== bad,
      result.answerPackage?.matchedTopicId,
    )
  }

  const overview = result.answerPackage?.answerOverview || ''
  for (const frag of exp.forbiddenOverview || []) {
    check(
      `${fix.id}/not_overview`,
      !overview.toLowerCase().includes(frag.toLowerCase()),
      frag,
    )
  }

  if (exp.mustOverviewOrSources) {
    const blob = overview + JSON.stringify(result.answerPackage?.sources || [])
    const hit = exp.mustOverviewOrSources.some((f) => blob.includes(f))
    check(`${fix.id}/must_cite`, hit, exp.mustOverviewOrSources.join('|'))
  }

  if (exp.freshBrief) {
    check(`${fix.id}/fresh`, Boolean(result.brief?.freshBrief), String(result.brief?.freshBrief))
  }

  if (exp.askNotWalkthrough && result.ask?.text) {
    check(
      `${fix.id}/ask`,
      !/walk through what happened|need the purchase story/i.test(result.ask.text),
      (result.ask.text || '').slice(0, 100),
    )
  }

  // HelpMatch: free help first
  const hm = result.helpMatch
  check(
    `${fix.id}/help_free`,
    (hm?.freeHelp?.length || 0) >= 1,
    `free=${hm?.freeHelp?.length || 0}`,
  )
  check(`${fix.id}/help_policy`, hm?.policy === 'free-first', hm?.policy || 'none')
  if (exp.topicId === 'housing-access') {
    const titles = (hm?.freeHelp || []).map((f) => f.title).join(' | ')
    check(
      `${fix.id}/help_housing`,
      /housing|planning|citizens advice/i.test(titles),
      titles.slice(0, 120),
    )
  }
  const ranked = hm?.ranked || []
  const firstSol = ranked.findIndex((r) => r.group === 'solicitors')
  const firstFree = ranked.findIndex((r) => r.group === 'freeHelp')
  if (firstSol >= 0) {
    check(`${fix.id}/help_order`, firstFree >= 0 && firstFree < firstSol, `free@${firstFree} sol@${firstSol}`)
  }
}

console.log(failed ? `\nFAIL (${failed})` : '\nPASS')
process.exit(failed ? 1 : 0)
