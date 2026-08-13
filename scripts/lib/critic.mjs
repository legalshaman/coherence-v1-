/**
 * Critic / Evaluator — hard gates first (deterministic), optional soft notes.
 * Prevents topic/pack mismatches (e.g. housing-access + CRA car overview).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const CONTRACTS_PATH = path.join(__dir, '../../src/data/agentContracts/contracts.json')

let contractsCache = null

function loadContracts() {
  if (contractsCache) return contractsCache
  try {
    contractsCache = JSON.parse(fs.readFileSync(CONTRACTS_PATH, 'utf8'))
  } catch {
    contractsCache = {
      topicPackMap: {
        'housing-access': 'neighbour-driveway-access',
        'consumer-car': 'car-reject-failed-repair',
        'crime-motoring': 'driving-ban-tyres',
      },
      forbiddenPackForTopic: {
        'housing-access': ['car-reject-failed-repair'],
        'crime-motoring': ['car-reject-failed-repair'],
      },
    }
  }
  return contractsCache
}

const SUCCESS_PREDICT =
  /\b(you will win|likely to (win|succeed)|strong claim|guaranteed|definitely entitled|how successful would this be:?\s*you)\b/i

const WALKTHROUGH =
  /walk through what happened|need the purchase story|describe (the|what) happened in order/i

const CRA_CAR_OVERVIEW = /faulty used car bought from a trader|Consumer Rights Act 2015 remedies ladder/i

const DIRECTORY_AS_LAW = /Directory\/Firms|wiki\/Directory.*(?:CRA|primary|legislation\.gov)/i

/**
 * @typedef {{ ok: boolean, score: number, errors: string[], critique: string, retryAgent: string | null }} CritiqueResult
 */

/**
 * Criticise classify / brief output.
 * @returns {CritiqueResult}
 */
export function critiqueClassify({ latestText, matterType, topicId, taxonomySlug }) {
  const errors = []
  const text = String(latestText || '')

  if (/neighbour|neighbor|car\s*port|carport|blocking access/i.test(text)) {
    if (matterType === 'consumer') {
      errors.push('classify: neighbour/driveway/carport must not be consumer')
    }
    if (
      !/driving ban|disqualif|banned from driving/i.test(text) &&
      topicId &&
      topicId !== 'housing-access' &&
      topicId !== 'housing-eviction'
    ) {
      errors.push(`classify: expected housing-access topic, got ${topicId}`)
    }
  }

  if (/driving ban|disqualif|banned from driving/i.test(text)) {
    if (matterType === 'consumer' || matterType === 'housing') {
      errors.push('classify: motoring ban must be crime not consumer/housing')
    }
    if (topicId && topicId !== 'crime-motoring') {
      errors.push(`classify: expected crime-motoring topic, got ${topicId}`)
    }
  }

  if (
    /used car|dealer|fault codes?|board computer|reject(?:ing)? (?:the )?car/i.test(text) &&
    !/car\s*port|carport|neighbour|driveway/i.test(text) &&
    matterType === 'housing'
  ) {
    errors.push('classify: used-car purchase should not be housing')
  }

  if (
    /\bpcns?\b/i.test(text) &&
    /\b(council|hounslow|london tribunal|permit|restricted (road|hours))\b/i.test(text)
  ) {
    if (matterType === 'employment' || taxonomySlug === 'employment') {
      errors.push('classify: council PCN / permit-road appeal must not be employment')
    }
  }

  if (
    (/\b(works?\s+van|garage)\b/i.test(text) &&
      /\b(repair|charged|expansion tank|faulty|workmanship)\b/i.test(text)) &&
    matterType === 'employment'
  ) {
    errors.push('classify: garage / works-van repair must not be employment')
  }

  const ok = errors.length === 0
  return {
    ok,
    score: ok ? 1 : 0,
    errors,
    critique: errors.join('; ') || 'classify ok',
    retryAgent: ok ? null : 'brief',
  }
}

/**
 * Criticise answer package vs live topic.
 * @returns {CritiqueResult}
 */
export function critiqueAnswer({ latestText, topicId, matterType, answerPackage, briefUnderstanding }) {
  const errors = []
  const contracts = loadContracts()
  const packId = answerPackage?.matchedTopicId || null
  const overview = String(answerPackage?.answerOverview || '')
  const text = String(latestText || '')
  const topic = topicId || ''
  const isVaultSynth = packId === 'vault-synthesized' || answerPackage?.origin === 'retrieve-llm'

  const forbidden = (contracts.forbiddenPackForTopic || {})[topic] || []
  if (packId && forbidden.includes(packId)) {
    errors.push(`answer: pack ${packId} forbidden for topic ${topic}`)
  }

  // Vault synthesis replaces fixed topic packs — skip expected-pack gate
  const expected = (contracts.topicPackMap || {})[topic]
  if (!isVaultSynth && expected && packId && packId !== expected) {
    errors.push(`answer: expected pack ${expected} for topic ${topic}, got ${packId}`)
  }

  // Hard: housing-access must never show CRA car trader overview
  if (
    (topic === 'housing-access' || /neighbour|driveway|car\s*port|carport/i.test(text)) &&
    CRA_CAR_OVERVIEW.test(overview)
  ) {
    errors.push('answer: CRA used-car overview on neighbour/driveway brief')
  }

  if (topic === 'consumer-car' && packId === 'neighbour-driveway-access') {
    errors.push('answer: housing pack on consumer-car brief')
  }

  if (
    /\bestate agent\b/i.test(text) &&
    /\b(flat|property|demolition|misrepresent|surveyor)\b/i.test(text) &&
    (CRA_CAR_OVERVIEW.test(overview) ||
      /consumer contracts.*regulations|used car bought from a trader|buying or repairing a car/i.test(
        overview,
      ))
  ) {
    errors.push('answer: used-car / online-consumer overview on estate-agent property brief')
  }

  if (SUCCESS_PREDICT.test(overview)) {
    errors.push('answer: predicts legal success / outcome')
  }

  if (DIRECTORY_AS_LAW.test(overview + JSON.stringify(answerPackage?.sources || []))) {
    errors.push('answer: Directory cited as primary law')
  }

  // Stale prior bleed: overview about trader car while text is housing
  if (
    /neighbour|driveway|car\s*port/i.test(text) &&
    /bought from a trader|used car bought/i.test(overview)
  ) {
    errors.push('answer: stale car/trader overview for housing brief')
  }

  // Prefer understanding alignment when present
  if (
    briefUnderstanding &&
    topic === 'housing-access' &&
    overview.length > 40 &&
    !/neighbour|neighbor|driveway|car\s*port|planning|right of way|access/i.test(overview)
  ) {
    errors.push('answer: overview does not reflect housing-access understanding')
  }

  const ok = errors.length === 0
  return {
    ok,
    score: ok ? 1 : Math.max(0, 1 - errors.length * 0.25),
    errors,
    critique: errors.join('; ') || 'answer ok',
    retryAgent: ok ? null : 'answer',
  }
}

/**
 * Criticise ask prompt.
 * @returns {CritiqueResult}
 */
export function critiqueAsk({ ask, eventCount = 0, storyLen = 0, topicId }) {
  const errors = []
  const text = String(ask?.text || '')

  if ((eventCount >= 3 || storyLen >= 120) && WALKTHROUGH.test(text)) {
    errors.push('ask: walkthrough after rich timeline')
  }

  if (
    topicId === 'housing-access' &&
    /england.*wales|which (nation|jurisdiction)|where are you based/i.test(text) &&
    /england/i.test(String(ask?.reason || '') + text) === false
  ) {
    // Soft: jurisdiction-first on clear England housing story
    if (/england/i.test(text) === false && eventCount >= 3) {
      errors.push('ask: prefer substance (deeds/planning) over jurisdiction for England housing brief')
    }
  }

  if (SUCCESS_PREDICT.test(text)) {
    errors.push('ask: predicts outcome')
  }

  const ok = errors.length === 0
  return {
    ok,
    score: ok ? 1 : 0.4,
    errors,
    critique: errors.join('; ') || 'ask ok',
    retryAgent: ok ? null : 'ask',
  }
}

/**
 * Criticise retrieve hits for topic.
 * @returns {CritiqueResult}
 */
export function critiqueRetrieve({ topicId, snippets = [] }) {
  const errors = []
  if (topicId === 'housing-access') {
    const craHeavy = snippets.filter(
      (s) =>
        /consumer rights act|cra s\.|faulty used car|repair and reject/i.test(
          `${s.title || ''} ${s.snippet || ''}`,
        ) && s.layer === 'primary-law',
    )
    if (craHeavy.length >= 3 && snippets.length <= 5) {
      errors.push('retrieve: CRA primary-law dominates housing-access query')
    }
  }
  const dirAsLaw = snippets.some(
    (s) => /Directory/i.test(s.path || s.title || '') && s.authority === 'primary',
  )
  if (dirAsLaw) errors.push('retrieve: Directory hit marked primary')

  const ok = errors.length === 0
  return {
    ok,
    score: ok ? 1 : 0.5,
    errors,
    critique: errors.join('; ') || 'retrieve ok',
    retryAgent: ok ? null : 'retrieve',
  }
}

/**
 * Criticise HelpMatch — free help must come before solicitors; Directory never as law.
 */
export function critiqueHelpMatch({ helpMatch, topicId, taxonomySlug = null }) {
  const errors = []
  const free = helpMatch?.freeHelp || []
  const solicitors = helpMatch?.solicitors || []
  const ranked = helpMatch?.ranked || []
  const slug = taxonomySlug || helpMatch?.taxonomySlug || null
  const pcn = slug === 'parking_pcn' || topicId === 'consumer-parking'

  if (free.length === 0) {
    errors.push('helpMatch: free help list empty')
  }

  if (solicitors.length > 0 && free.length === 0) {
    errors.push('helpMatch: firms before free help')
  }

  if (helpMatch?.policy !== 'free-first') {
    errors.push('helpMatch: policy must be free-first')
  }

  // First ranked items should be free tier
  const firstSol = ranked.findIndex((r) => r.group === 'solicitors' || r.tier === 'solicitor')
  const firstFree = ranked.findIndex((r) => r.group === 'freeHelp' || r.tier === 'free')
  if (firstSol >= 0 && (firstFree < 0 || firstSol < firstFree)) {
    errors.push('helpMatch: solicitor ranked before free help')
  }

  for (const s of solicitors) {
    if (/Directory\/Firms|wiki\/Directory/i.test(`${s.url || ''} ${s.blurb || ''}`)) {
      // soft — directory URLs to legalshaman search are ok
    }
    // 5+ article gate only for firm-topic influencers; live SRA register rows are exempt
    if (s.source !== 'sra-live' && s.type !== 'sra-live') {
      if ((s.articleCount || 0) > 0 && (s.articleCount || 0) < 5) {
        errors.push(`helpMatch: firm below 5+ threshold: ${s.title}`)
      }
    }
  }

  if (topicId === 'housing-access') {
    const hasHousingHelp = free.some((f) => /housing|planning|citizens advice/i.test(f.title + f.url))
    if (!hasHousingHelp) errors.push('helpMatch: housing-access missing housing free help')
  }

  if (slug && helpMatch?.taxonomySlug && helpMatch.taxonomySlug !== slug) {
    errors.push(
      `helpMatch: taxonomy drift — overview ${slug} vs match ${helpMatch.taxonomySlug}`,
    )
  }

  if (pcn) {
    if (helpMatch?.matterType === 'employment' || helpMatch?.topicId === 'employment-rights') {
      errors.push('helpMatch: PCN issue must not match as employment — deliver PCN or RTA firms')
    }
    const hasPcnHelp = free.some((f) =>
      /parking|pcn|tribunal|citizens advice/i.test(`${f.title || ''} ${f.url || ''}`),
    )
    if (!hasPcnHelp) errors.push('helpMatch: parking_pcn missing PCN free help')
    if (solicitors.length > 0) {
      const employmentOnly = solicitors.filter((s) => {
        const hay = `${s.title || ''} ${s.blurb || ''}`
        return /employment/i.test(hay) && !/motoring|rta|parking|pcn|crime|consumer/i.test(hay)
      })
      if (employmentOnly.length === solicitors.length) {
        errors.push('helpMatch: PCN/RTA issue returned employment-only solicitor cards')
      }
    }
  }

  const ok = errors.length === 0
  return {
    ok,
    score: ok ? 1 : 0.4,
    errors,
    critique: errors.join('; ') || 'helpMatch ok',
    retryAgent: ok ? null : 'helpMatch',
  }
}

export function critiqueCite({ cite }) {
  const ok = Boolean(cite?.ok)
  const errors = ok ? [] : [...(cite?.errors || ['cite failed'])]
  return {
    ok,
    score: ok ? 1 : 0,
    errors,
    critique: errors.join('; ') || 'cite ok',
    retryAgent: ok ? null : 'answer',
  }
}

/**
 * Merge multiple critiques — fail if any hard fail.
 */
export function mergeCritiques(parts) {
  const errors = []
  let retryAgent = null
  let score = 1
  for (const p of parts || []) {
    if (!p) continue
    if (!p.ok) {
      errors.push(...(p.errors || []))
      if (!retryAgent && p.retryAgent) retryAgent = p.retryAgent
    }
    score = Math.min(score, typeof p.score === 'number' ? p.score : p.ok ? 1 : 0)
  }
  return {
    ok: errors.length === 0,
    score,
    errors,
    critique: errors.join('; ') || 'all gates passed',
    retryAgent,
  }
}

export function getContracts() {
  return loadContracts()
}
