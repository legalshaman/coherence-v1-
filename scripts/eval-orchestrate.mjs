/**
 * Orchestrate smoke: knowledge retrieve always; full OpenRouter path when key set.
 *
 * Usage:
 *   node scripts/eval-orchestrate.mjs
 *   node scripts/eval-orchestrate.mjs --retrieve-only
 */
import { openRouterConfig } from './lib/openrouter.mjs'
import { knowledgeStats, retrieveKnowledge } from './lib/knowledge-retrieve.mjs'
import { orchestrateIntake } from './lib/llm-orchestrate.mjs'
import { retrieveWithCoherence } from './lib/phase3-harness.mjs'

const retrieveOnly = process.argv.includes('--retrieve-only')

const CAR_CLAIM = `Advice needed regarding a rejected car claim

Basically I bought a used car for over £20000, 4 years old with low mileage.

After 5 months we discovered faults after we sent the car for a service with our regular mechanic. It was an electrical fault with the board computer, which stops the service information from being updated, and the fault also stops us from seeing things like tyre pressure, oil levels and other safety prompts with the car. Mechanic ran a diagnostic scan, which brought up a lot of fault codes. We purchased a warranty with the car at the time we bought it so contacted the dealer straight away.

Dealer agreed to have the car repaired. They had replaced the battery and said that everything was fixed, but also said the battery was not covered under warranty so there was a charge of over £150. At the time we accepted this and paid for the battery.

Car went back to mechanic 3 days later for the service, but the board computer was still broken. They told us there'd been a misunderstanding and they hadn't even looked at the board computer. Got an independent auto electrician to look at the car — still faults and board computer not working.

Told them we were within 6 months and had lost confidence so were rejecting the car and seeking a refund. They refused and said the only option was another repair. Their legal defence is that because they charged me for the battery, it doesn't count as their one opportunity to repair. I've issued a Court money claim online.`

const session = {
  rawInputs: [],
  events: [],
  whatHappened: '',
  howCaused: '',
  goal: '',
  parties: [],
  documents: [],
  matterType: 'unknown',
  jurisdiction: 'Unknown',
  locationHint: '',
  mode: 'dispute',
  softFlags: [],
  safetyRisk: false,
  answeredPromptIds: [],
}

let failed = 0
function check(name, ok, detail) {
  console.log(`${ok ? '✓' : '✗'} ${name}: ${detail}`)
  if (!ok) failed += 1
}

console.log('\nOrchestrate smoke\n')

const stats = knowledgeStats()
check(
  'knowledge_loaded',
  stats.domainPages > 0 && stats.guides > 0,
  `domain ${stats.domainPages} · guides ${stats.guides} · signpost ${stats.signpost} · cra ${stats.cra}`,
)

const snippets = retrieveKnowledge({
  query: CAR_CLAIM,
  matterType: 'consumer',
  frameIds: ['cons-faulty', 'cons-refund'],
  limit: 10,
})

check('retrieve_count', snippets.length >= 4, `${snippets.length} snippets`)
const layers = new Set(snippets.map((s) => s.layer))
check(
  'retrieve_dworkin_or_cra',
  [...layers].some((l) => /dworkin|primary-law/.test(l || '')),
  `layers: ${[...layers].join(', ')}`,
)

// Coherence search (Phase 3) — always on for retrieve smoke
const coh = retrieveWithCoherence(
  {
    ...session,
    whatHappened: CAR_CLAIM,
    rawInputs: [CAR_CLAIM],
    matterType: 'consumer',
    events: [
      { id: 'e1', kind: 'event', label: 'Bought used car' },
      { id: 'e2', kind: 'event', label: 'Faults after service' },
      { id: 'e3', kind: 'event', label: 'Rejected car seeking refund' },
    ],
  },
  6,
)
check(
  'coherence_hits',
  (coh.hits || []).length >= 1,
  `${(coh.hits || []).length} hits · frames ${(coh.frames || []).map((f) => f.id).join(',') || 'none'}`,
)
check(
  'coherence_layer',
  (coh.hits || []).some((h) => h.layer === 'coherence-wiki'),
  (coh.hits || [])
    .slice(0, 3)
    .map((h) => h.title)
    .join(' | ')
    .slice(0, 120),
)
const titles = snippets.map((s) => s.title.toLowerCase()).join(' | ')
check(
  'retrieve_car_or_cra',
  /car|faulty|refund|consumer|cra|repair|reject|goods/.test(titles),
  titles.slice(0, 160),
)

if (retrieveOnly) {
  console.log(failed ? `\nFAIL (${failed})` : '\nPASS (retrieve-only)')
  process.exit(failed ? 1 : 0)
}

const { apiKey } = openRouterConfig()
if (!apiKey) {
  console.log('\n(skip full orchestrate — OPENROUTER_API_KEY empty)')
  console.log(failed ? `\nFAIL retrieve (${failed})` : '\nPASS retrieve (no LLM key)')
  process.exit(failed ? 1 : 0)
}

console.log('\nCalling OpenRouter orchestrate…')
const result = await orchestrateIntake({
  session,
  latestText: CAR_CLAIM,
  clarifiers: [],
  heuristicPrompt: {
    id: 'gap_incident_detail',
    text: 'Walk through what happened in order, from the first event to now.',
    reason: 'Need the purchase story.',
  },
  frameIds: ['cons-faulty', 'cons-refund'],
})

check('orchestrate_result', Boolean(result?.timeline), result ? 'ok' : 'null')
if (result?.timeline) {
  const n = result.timeline.events?.length || 0
  check('timeline_events', n >= 8, `${n} events`)
  check(
    'matter_consumer',
    result.timeline.matterType === 'consumer' || /car|dealer|refund|fault/.test(result.timeline.whatHappened || ''),
    result.timeline.matterType || 'inferred from story',
  )
  check(
    'understanding_present',
    Boolean(result.timeline.understanding) || Boolean(result.timeline.clientQuestion),
    (result.timeline.understanding || result.timeline.clientQuestion || '').slice(0, 100),
  )
  check(
    'what_happened',
    (result.timeline.whatHappened || '').length >= 80,
    `${(result.timeline.whatHappened || '').length} chars`,
  )
}

if (result?.prompt) {
  const text = result.prompt.text || ''
  check(
    'ask_not_walkthrough',
    !/walk through what happened|need the purchase story/i.test(text),
    text.slice(0, 120),
  )
  check(
    'ask_cites_knowledge',
    /wiki|cra|citizens|consumer|guidance|pathway|faulty|used car|repair|refund|understanding|timeline/i.test(
      `${result.prompt.reason || ''} ${text}`,
    ),
    (result.prompt.reason || '').slice(0, 140),
  )
  const orchLayers = new Set((result.snippets || []).map((s) => s.layer))
  check(
    'orchestrate_uses_coherence',
    orchLayers.has('coherence-wiki') || (result.coherence?.frames || []).length > 0,
    `layers: ${[...orchLayers].join(', ')} · frames ${(result.coherence?.frames || []).map((f) => f.id).join(',')}`,
  )
} else {
  check('ask_present', false, 'no prompt returned')
}

// Motoring / driving ban — LLM should classify crime and ask a substance fact
const MOTORING = `I am currently banned from driving. My car is parked on my driveway with flat tyres. Am I allowed to inflate the tyres using a portable air compressor while the car stays on the driveway? I do not want to break the law about being in charge of a vehicle.`

console.log('\nCalling OpenRouter orchestrate (motoring)…')
const motor = await orchestrateIntake({
  session: { ...session, matterType: 'unknown', mode: 'info' },
  latestText: MOTORING,
  clarifiers: [],
  heuristicPrompt: {
    id: 'gap_jurisdiction',
    text: 'Which nation are you in — England and Wales, Scotland, or Northern Ireland?',
    reason: 'Jurisdiction unknown.',
  },
  frameIds: [],
})

check('motoring_result', Boolean(motor?.timeline), motor ? 'ok' : 'null')
if (motor?.timeline) {
  check(
    'motoring_matter_crime',
    motor.timeline.matterType === 'crime',
    motor.timeline.matterType || 'none',
  )
  check(
    'motoring_understanding',
    Boolean(motor.timeline.understanding || motor.timeline.clientQuestion),
    (motor.timeline.understanding || motor.timeline.clientQuestion || '').slice(0, 120),
  )
}
if (motor?.prompt) {
  const mt = motor.prompt.text || ''
  check(
    'motoring_ask_not_jurisdiction',
    !/england.*wales|scotland|northern ireland|where are you based|which (nation|jurisdiction)/i.test(mt),
    mt.slice(0, 140),
  )
  check(
    'motoring_ask_substance',
    /engine|seat|tyre|tire|compressor|driveway|move|ignition|start|control|charge/i.test(mt),
    mt.slice(0, 140),
  )
} else {
  check('motoring_ask_present', false, 'no prompt')
}

console.log(failed ? `\nFAIL (${failed})` : '\nPASS')
process.exit(failed ? 1 : 0)
