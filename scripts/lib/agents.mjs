/**
 * Schema-bound agent wrappers for master orchestration.
 */
import { understandBriefWithLlm, understandBriefHeuristic } from './brief-agent.mjs'
import { openRouterConfig } from './openrouter.mjs'
import { retrieveKnowledge } from './knowledge-retrieve.mjs'
import { retrieveWithCoherence } from './phase3-harness.mjs'
import { askWithKnowledge } from './llm-orchestrate.mjs'
import { runAnswerAgent, runCiteAgent } from './answer-agent.mjs'
import { runHelpMatchAgent, classifyFromMatterFrame } from './help-match-agent.mjs'
import { runTaxonomyAgent } from './taxonomy-resolve.mjs'
import { runMatterResolutionAgent } from './matter-resolution-agent.mjs'

export { runTaxonomyAgent, runMatterResolutionAgent }

/**
 * BriefAgent — LLM + heuristics.
 */
export async function runBriefAgent({ latestText, session = {}, critique = null }) {
  const { apiKey } = openRouterConfig()
  let sessionIn = { ...session }
  if (critique) {
    sessionIn = {
      ...sessionIn,
      _critique: critique,
      // Force fresh when critic says prior/topic bleed
      forceFresh: /fresh|prior|stale|consumer|CRA used-car/i.test(critique),
    }
  }
  const brief = apiKey
    ? await understandBriefWithLlm(latestText, sessionIn)
    : understandBriefHeuristic(latestText, sessionIn)

  if (critique && /housing-access|driveway|carport|consumer must not/i.test(critique)) {
    if (/neighbour|driveway|car\s*port|carport/i.test(latestText)) {
      brief.topicId = 'housing-access'
      brief.matterType = 'housing'
      brief.freshBrief = true
    }
  }

  return { agent: 'brief', ...brief }
}

/**
 * ClassifyAgent — TaxonomyAgent first, then battle-tested hard overrides.
 */
export function runClassifyAgent({ brief, latestText, critique, taxonomy = null }) {
  let matterType = taxonomy?.matterType || brief?.matterType || 'unknown'
  let topicId = taxonomy?.topicId || brief?.topicId || 'general'
  let taxonomySlug = taxonomy?.taxonomySlug || null
  const text = String(latestText || '')
  const isPcn =
    taxonomySlug === 'parking_pcn' ||
    /\bpcns?\b/i.test(text) ||
    /\bpenalty charge/i.test(text) ||
    (/\b(parking ticket|parking fine)\b/i.test(text) &&
      /\b(council|appeal|permit|london tribunal)\b/i.test(text))

  // Motoring ban before housing (stories often mention driveway for tyre inflation)
  if (/driving ban|disqualif|banned from driving|in charge of (?:a |the )?vehicle/i.test(text)) {
    matterType = 'crime'
    topicId = 'crime-motoring'
  } else if (
    !isPcn &&
    (/neighbour|neighbor|car\s*port|carport|blocking access|easement|right of way/i.test(text) ||
      (/driveway/i.test(text) && /neighbour|neighbor|planning permission|car\s*port/i.test(text)))
  ) {
    matterType = 'housing'
    topicId = 'housing-access'
  } else if (
    !isPcn &&
    /used car|dealer|fault codes?|reject(?:ing)? (?:the )?car/i.test(text) &&
    !/car\s*port|carport|neighbour/i.test(text)
  ) {
    matterType = 'consumer'
    topicId = 'consumer-car'
    if (!taxonomySlug || taxonomySlug === 'employment') taxonomySlug = 'consumer_vehicle_repair'
  } else if (isPcn) {
    matterType = 'consumer'
    topicId = 'consumer-parking'
    taxonomySlug = 'parking_pcn'
  } else if (
    /\bestate agent\b/i.test(text) &&
    /\b(flat|house|property|building|demolition|cladding|surveyor|conveyanc|misrepresent|cash only)\b/i.test(
      text,
    )
  ) {
    matterType = 'conveyancing'
    topicId = 'conveyancing-purchase'
    taxonomySlug = 'conveyancing'
  }

  if (critique && /must not be consumer/i.test(critique)) {
    if (/neighbour|carport|blocking access/i.test(text)) {
      matterType = 'housing'
      topicId = 'housing-access'
    }
  }
  if (critique && /motoring|crime-motoring|disqualif/i.test(critique)) {
    matterType = 'crime'
    topicId = 'crime-motoring'
  }

  return {
    agent: 'classify',
    matterType,
    topicId,
    frameHints: brief?.frameHints || [],
    matterConfidence:
      taxonomy?.confidence === 'high' ? 0.9 : taxonomy?.confidence === 'medium' ? 0.75 : brief?.matterConfidence ?? 0.7,
    taxonomySlug,
    taxonomyConfidence: taxonomy?.confidence || null,
    taxonomyReason: taxonomy?.reason || null,
    taxonomyCandidates: taxonomy?.candidates || [],
    searchBoostTerms: taxonomy?.searchBoostTerms || [],
  }
}

/**
 * TimelineAgent — from brief events (already built); re-slice on critique.
 */
export function runTimelineAgent({ brief, latestText }) {
  const events = brief?.events || []
  return {
    agent: 'timeline',
    events,
    whatHappened: brief?.whatHappened || latestText,
    eventCount: events.length,
  }
}

/**
 * RetrieveAgent — knowledge stack with topic-aware query.
 */
export function runRetrieveAgent({ latestText, brief, classify, frameIds = [], matterFrame = null }) {
  const topicId = classify?.topicId || brief?.topicId
  const matterType = classify?.matterType || brief?.matterType || 'unknown'
  const query = [
    ...(matterFrame?.concepts || classify?.searchBoostTerms || []).slice(0, 6),
    brief?.clientQuestion,
    brief?.understanding,
    brief?.whatHappened,
    latestText,
  ]
    .filter(Boolean)
    .join(' ')

  // Avoid CRA-heavy query terms for housing-access
  const safeQuery =
    topicId === 'housing-access'
      ? `${query} neighbour driveway right of way planning permission housing`
          .replace(/\b(refund|dealer|faulty used car|CRA)\b/gi, '')
      : query

  const session = {
    whatHappened: brief?.whatHappened || latestText,
    matterType,
    events: (brief?.events || []).map((e, i) => ({
      id: `t-${i}`,
      kind: 'event',
      label: e.label,
      rawSpan: e.rawSpan,
    })),
    rawInputs: [latestText],
    goal: brief?.goal || '',
    parties: brief?.parties || [],
    documents: brief?.documents || [],
    jurisdiction: brief?.jurisdiction || 'Unknown',
  }

  const coherence = retrieveWithCoherence(session, 8)
  const rankedFrameIds =
    (classify?.frameHints || []).filter((id) => String(id).includes('-')).length > 0
      ? classify.frameHints
      : (coherence.frames || []).map((f) => f.id).filter(Boolean).length > 0
        ? coherence.frames.map((f) => f.id)
        : frameIds

  let snippets = retrieveKnowledge({
    query: safeQuery,
    matterType,
    frameIds: rankedFrameIds,
    limit: 12,
    preferLegalShaman: true,
    taxonomySlug:
      matterFrame?.primaryIssues?.[0]?.slug || classify?.taxonomySlug || null,
  })

  // Filter CRA primary-law noise for housing-access
  if (topicId === 'housing-access') {
    snippets = snippets.filter(
      (s) =>
        !(
          s.layer === 'primary-law' &&
          /consumer rights act|cra s\.|faulty used car/i.test(`${s.title} ${s.snippet || ''}`)
        ),
    )
  }

  // Answer grounding: Legal Shaman vault first. Coherence pathway pages are thin playbooks — demote them.
  const coherenceHits = (coherence.hits || []).filter(
    (h) => !/pathway-|deposit \/ rent|disrepair \/ conditions/i.test(`${h.id || ''} ${h.title || ''}`),
  )
  const merged = []
  const seen = new Set()
  for (const hit of [...snippets, ...coherenceHits]) {
    const key = String(hit.title || hit.id || '')
      .toLowerCase()
      .slice(0, 48)
    if (!key || seen.has(key)) continue
    seen.add(key)
    merged.push(hit)
    if (merged.length >= 12) break
  }

  return {
    agent: 'retrieve',
    snippets: merged,
    layers: [...new Set(merged.map((s) => s.layer).filter(Boolean))],
    frames: coherence.frames || [],
  }
}

/**
 * AskAgent — knowledge-grounded follow-up.
 */
export async function runAskAgent({
  latestText,
  brief,
  classify,
  retrieve,
  heuristicPrompt = null,
  critique = null,
}) {
  const session = {
    whatHappened: brief?.whatHappened || latestText,
    matterType: classify?.matterType || brief?.matterType || 'unknown',
    events: (brief?.events || []).map((e, i) => ({
      id: `a-${i}`,
      kind: 'event',
      label: e.label,
      rawSpan: e.rawSpan,
      dateApprox: e.dateApprox,
    })),
    rawInputs: [latestText],
    goal: brief?.goal || '',
    parties: brief?.parties || [],
    documents: brief?.documents || [],
    jurisdiction: brief?.jurisdiction || 'Unknown',
    answeredPromptIds: [],
  }

  const timeline = {
    ...brief,
    matterType: classify?.matterType || brief?.matterType,
    understanding: brief?.understanding,
    clientQuestion: brief?.clientQuestion,
    openUncertainties: brief?.openUncertainties,
  }

  let clarifiers = (brief?.openUncertainties || []).map((u) => ({
    id: u.id,
    text: u.suggestedAsk,
    reason: u.whyItMatters || 'uncertainty',
  }))

  if (critique && /jurisdiction|walkthrough/i.test(critique) && clarifiers[0]) {
    // Prefer first substance uncertainty
    clarifiers = clarifiers.filter((c) => !/jurisdiction|nation|england and wales/i.test(c.text))
  }

  const prompt = await askWithKnowledge({
    session,
    timeline,
    snippets: retrieve?.snippets || [],
    clarifiers,
    heuristicPrompt,
  })

  if (!prompt && clarifiers[0]) {
    return {
      agent: 'ask',
      id: clarifiers[0].id,
      text: clarifiers[0].text,
      kind: 'open',
      reason: clarifiers[0].reason,
      options: [],
    }
  }

  return prompt ? { agent: 'ask', ...prompt } : { agent: 'ask', text: null }
}

export { runAnswerAgent, runCiteAgent, runHelpMatchAgent, classifyFromMatterFrame }
