/**
 * Matter Resolution — single frontier call (#1).
 * Replaces separate Brief, Taxonomy, Timeline, Ask, and query-planning LLM calls.
 *
 * Returns MatterFrame + ResearchPlan + HelpIntent + decision/confidence gates.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chatJson, openRouterConfig } from './openrouter.mjs'
import { understandBriefHeuristic, detectTopicId } from './brief-agent.mjs'
import { resolveTaxonomyFromStory } from './taxonomy-resolve.mjs'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const POLICY = JSON.parse(fs.readFileSync(path.join(__dir, 'taxonomy-policy.json'), 'utf8'))
const ALLOWED_SLUGS = Object.keys(POLICY.slugMap || {})

function parseJsonContent(content) {
  if (!content) return null
  try {
    const cleaned = String(content)
      .replace(/^```json\s*/i, '')
      .replace(/```$/i, '')
      .trim()
    return JSON.parse(cleaned)
  } catch {
    return null
  }
}

function clip(text, max = 78) {
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (t.length <= max) return t
  return `${t.slice(0, max - 1).trim()}…`
}

function clamp01(n, fallback = 0.5) {
  if (typeof n !== 'number' || Number.isNaN(n)) return fallback
  return Math.min(1, Math.max(0, n))
}

function validSlug(slug) {
  const s = String(slug || '').trim()
  return s && ALLOWED_SLUGS.includes(s) ? s : null
}

function normalizeIssue(row) {
  const slug = validSlug(row?.slug)
  if (!slug) return null
  return {
    slug,
    confidence: clamp01(row?.confidence, 0.7),
    reason: String(row?.reason || 'matter_resolution').slice(0, 200),
  }
}

function normalizeEvent(row, i) {
  const description = String(row?.description || row?.fact || '').trim()
  if (description.length < 8) return null
  return {
    id: String(row?.id || `e${i + 1}`),
    type: String(row?.type || 'event').slice(0, 48),
    description,
    fact: description,
    dateApprox: row?.dateApprox ? String(row.dateApprox).trim() : undefined,
    participants: Array.isArray(row?.participants) ? row.participants.map(String).slice(0, 8) : [],
    relationships: Array.isArray(row?.relationships) ? row.relationships.map(String).slice(0, 6) : [],
    supportsIssues: (Array.isArray(row?.supportsIssues) ? row.supportsIssues : [])
      .map(validSlug)
      .filter(Boolean)
      .slice(0, 4),
    disputed: row?.disputed !== false,
    confidence: clamp01(row?.confidence, 0.75),
  }
}

function normalizeAmbiguity(row, i) {
  const question = String(row?.question || '').trim()
  if (question.length < 12) return null
  const materiality = ['low', 'medium', 'high'].includes(row?.materiality)
    ? row.materiality
    : 'medium'
  return {
    question,
    whyItMatters: String(row?.whyItMatters || 'Affects legal routing.').slice(0, 240),
    materiality,
    affectsIssues: (Array.isArray(row?.affectsIssues) ? row.affectsIssues : [])
      .map(validSlug)
      .filter(Boolean),
    affectsRetrieval: row?.affectsRetrieval !== false,
    blocking: Boolean(row?.blocking) || materiality === 'high',
    reason: row?.reason ? String(row.reason).slice(0, 120) : undefined,
  }
}

function normalizeProposition(row, i) {
  const question = String(row?.question || '').trim()
  if (question.length < 12) return null
  const priority = ['blocking', 'required', 'optional'].includes(row?.priority)
    ? row.priority
    : 'required'
  const issue = validSlug(row?.issue) || String(row?.issue || 'general').slice(0, 48)
  return {
    id: String(row?.id || `P${i + 1}`),
    issue,
    question,
    priority,
  }
}

function heuristicResolution(latestText, session = {}) {
  const brief = understandBriefHeuristic(latestText, session)
  const taxonomy = resolveTaxonomyFromStory({
    latestText,
    clientQuestion: brief.clientQuestion || '',
    understanding: brief.understanding || '',
  })
  const primarySlug =
    validSlug(taxonomy.taxonomySlug) ||
    (brief.topicId === 'housing-access'
      ? 'neighbour_dispute'
      : brief.topicId === 'consumer-car'
        ? 'consumer_vehicle_repair'
        : brief.topicId === 'crime-motoring'
          ? 'criminal_defence'
          : 'consumer')

  const events = (brief.events || []).map((e, i) =>
    normalizeEvent(
      {
        id: `e${i + 1}`,
        type: 'event',
        description: e.rawSpan || e.label,
        dateApprox: e.dateApprox,
        supportsIssues: [primarySlug],
        disputed: true,
        confidence: 0.6,
      },
      i,
    ),
  ).filter(Boolean)

  const ambiguities = (brief.openUncertainties || []).map((u, i) =>
    normalizeAmbiguity(
      {
        question: u.suggestedAsk,
        whyItMatters: u.whyItMatters,
        materiality: 'medium',
        blocking: false,
      },
      i,
    ),
  ).filter(Boolean)

  const needsClarification = ambiguities.some((a) => a.blocking) || taxonomy.confidence === 'low'

  return normalizeMatterResolutionPayload(
    {
      understanding: brief.understanding,
      clientQuestion: brief.clientQuestion,
      matterType: brief.matterType,
      topicId: brief.topicId,
      decision: {
        canProceed: !needsClarification,
        needsClarification,
        clarificationQuestion: ambiguities[0]?.question || null,
      },
      confidence: {
        matter: taxonomy.confidence === 'high' ? 0.82 : taxonomy.confidence === 'medium' ? 0.68 : 0.45,
        researchPlan: taxonomy.confidence === 'high' ? 0.78 : 0.55,
      },
      matterFrame: {
        primaryIssues: [{ slug: primarySlug, confidence: 0.75, reason: 'heuristic-fallback' }],
        secondaryIssues: (taxonomy.candidates || [])
          .slice(1, 3)
          .map((c) => normalizeIssue({ slug: c.slug, confidence: 0.4, reason: 'heuristic-candidate' }))
          .filter(Boolean),
        parties: (brief.parties || []).map((p, i) => ({
          id: `p${i + 1}`,
          role: p.role || 'party',
          label: p.label,
        })),
        capacities: [],
        relationships: [],
        events,
        objectives: brief.goal ? [brief.goal] : [],
        concepts: taxonomy.searchBoostTerms || [],
        exclusions: [],
        ambiguities,
        resolutionStatus: needsClarification ? 'partially_resolved' : 'resolved',
        retrievalScope: [primarySlug],
      },
      researchPlan: {
        retrievalScopes: [primarySlug],
        queries: [brief.clientQuestion, brief.understanding, latestText].filter(Boolean).slice(0, 3),
        requiredPropositions: [],
      },
      helpIntent: {
        practiceAreas: [POLICY.slugMap[primarySlug]?.matterType || brief.matterType].filter(Boolean),
        freeHelpTypes: [],
      },
    },
    { latestText, session, source: 'heuristic-fallback' },
  )
}

/**
 * Normalize raw LLM or heuristic payload into production contract.
 */
export function normalizeMatterResolutionPayload(raw, ctx = {}) {
  const { latestText = '', session = {}, source = 'llm' } = ctx
  const mf = raw?.matterFrame || {}
  const primaryIssues = (Array.isArray(mf.primaryIssues) ? mf.primaryIssues : [])
    .map(normalizeIssue)
    .filter(Boolean)
  const secondaryIssues = (Array.isArray(mf.secondaryIssues) ? mf.secondaryIssues : [])
    .map(normalizeIssue)
    .filter(Boolean)

  const events = (Array.isArray(mf.events) ? mf.events : [])
    .map(normalizeEvent)
    .filter(Boolean)
  const ambiguities = (Array.isArray(mf.ambiguities) ? mf.ambiguities : [])
    .map(normalizeAmbiguity)
    .filter(Boolean)

  const decision = {
    canProceed: raw?.decision?.canProceed !== false && !raw?.decision?.needsClarification,
    needsClarification: Boolean(raw?.decision?.needsClarification),
    clarificationQuestion: raw?.decision?.clarificationQuestion
      ? String(raw.decision.clarificationQuestion).trim()
      : ambiguities.find((a) => a.blocking)?.question || null,
  }
  if (decision.needsClarification) decision.canProceed = false

  const confidence = {
    matter: clamp01(raw?.confidence?.matter, primaryIssues[0]?.confidence ?? 0.6),
    researchPlan: clamp01(raw?.confidence?.researchPlan, 0.65),
  }

  const rp = raw?.researchPlan || {}
  const requiredPropositions = (Array.isArray(rp.requiredPropositions) ? rp.requiredPropositions : [])
    .map(normalizeProposition)
    .filter(Boolean)

  const primarySlug = primaryIssues[0]?.slug || null
  const mapped = primarySlug ? POLICY.slugMap[primarySlug] : null

  const understanding = String(raw?.understanding || '').trim()
  const clientQuestion = String(raw?.clientQuestion || '').trim()
  const matterType = mapped?.matterType || String(raw?.matterType || 'unknown')
  const topicId = mapped?.topicId || String(raw?.topicId || detectTopicId(latestText))

  const briefEvents = events.map((e) => ({
    label: clip(e.description, 78),
    rawSpan: e.description,
    dateApprox: e.dateApprox,
    actors: e.participants,
  }))

  const brief = {
    agent: 'brief',
    source: `matter_resolution:${source}`,
    freshBrief: true,
    understanding,
    clientQuestion,
    matterType,
    topicId,
    matterConfidence: confidence.matter,
    frameHints: primarySlug ? [topicId] : [],
    goal: (mf.objectives || [])[0] || '',
    mode: 'dispute',
    events: briefEvents.length ? briefEvents : understandBriefHeuristic(latestText, session).events,
    whatHappened: String(raw?.whatHappened || latestText).trim(),
    parties: (mf.parties || []).map((p) => ({
      label: String(p.label || '').trim(),
      role: p.role ? String(p.role) : undefined,
    })).filter((p) => p.label),
    documents: [],
    jurisdiction: raw?.jurisdiction || session.jurisdiction || 'Unknown',
    locationHint: raw?.locationHint || session.locationHint || '',
    openUncertainties: ambiguities.map((a, i) => ({
      id: `u${i + 1}`,
      whyItMatters: a.whyItMatters,
      suggestedAsk: a.question,
    })),
  }

  const taxonomy = {
    taxonomySlug: primarySlug,
    matterType,
    topicId,
    confidence:
      confidence.matter >= 0.85 ? 'high' : confidence.matter >= 0.65 ? 'medium' : 'low',
    reason: `matter_resolution:${source}`,
    candidates: [...primaryIssues, ...secondaryIssues].map((i) => ({
      slug: i.slug,
      score: Math.round(i.confidence * 55),
      sources: [i.reason],
    })),
    searchBoostTerms: Array.isArray(mf.concepts) ? mf.concepts.map(String).slice(0, 6) : [],
    closeCall: secondaryIssues.length > 0 && secondaryIssues[0].confidence / primaryIssues[0].confidence >= 0.78,
  }

  const matterFrameStub = {
    primaryIssues,
    secondaryIssues,
    parties: mf.parties || [],
    capacities: mf.capacities || [],
    relationships: mf.relationships || [],
    events,
    objectives: Array.isArray(mf.objectives) ? mf.objectives.map(String).slice(0, 6) : [],
    concepts: Array.isArray(mf.concepts) ? mf.concepts.map(String).slice(0, 12) : [],
    exclusions: Array.isArray(mf.exclusions) ? mf.exclusions.map(String) : [],
    ambiguities,
    resolutionStatus: mf.resolutionStatus || (decision.canProceed ? 'resolved' : 'partially_resolved'),
    retrievalScope:
      Array.isArray(mf.retrievalScope) && mf.retrievalScope.length
        ? mf.retrievalScope.map(String)
        : primarySlug
          ? [primarySlug]
          : [],
    overallConfidence: confidence.matter,
  }

  const researchPlan = {
    retrievalScopes: Array.isArray(rp.retrievalScopes)
      ? rp.retrievalScopes.map(String)
      : matterFrameStub.retrievalScope,
    queries: Array.isArray(rp.queries) ? rp.queries.map(String).slice(0, 8) : [],
    requiredPropositions,
  }

  const helpIntent = {
    practiceAreas: Array.isArray(raw?.helpIntent?.practiceAreas)
      ? raw.helpIntent.practiceAreas.map(String)
      : mapped?.matterType
        ? [mapped.matterType]
        : [],
    freeHelpTypes: Array.isArray(raw?.helpIntent?.freeHelpTypes)
      ? raw.helpIntent.freeHelpTypes.map(String)
      : [],
  }

  return {
    agent: 'matter_resolution',
    source,
    understanding,
    clientQuestion,
    decision,
    confidence,
    matterFrame: matterFrameStub,
    researchPlan,
    helpIntent,
    brief,
    taxonomy,
    skipLegacyLlm: true,
  }
}

const MATTER_RESOLUTION_SYSTEM = `You are Legal Shaman's Matter Resolution orchestrator — the single reasoning director for a client submission.

Your job in ONE pass:
1. Understand the live legal dispute (not scene-setting backdrop).
2. Build a MatterFrame: issues, parties, events, relationships, exclusions, ambiguities.
3. Decide whether research can proceed or a material clarification is needed FIRST.
4. Emit a research plan with required propositions (what must be established before an answer is defensible).
5. Route help intent (practice areas).

Critical rules:
- Neighbour / driveway / car port / planning / right of way → neighbour_dispute or housing — NOT consumer_vehicle_repair.
- "Car port" is NOT a used-car purchase. Do not classify driveway disputes as consumer car repair.
- Employment mentioned as backdrop ("at my work", "colleague") is NOT employment law if the dispute is PCN, garage repair, landlord, etc.
- PCN / penalty charge → parking_pcn.
- Used car / dealer / warranty / reject car → consumer_vehicle_repair.
- Driving ban / disqualification → criminal_defence.

Allowed issue slugs: ${ALLOWED_SLUGS.join(', ')}

If facts are too vague to research safely, set decision.needsClarification=true and list blocking ambiguities.

requiredPropositions describe what evidence must support the eventual answer — NOT search queries.
Each proposition needs: id, issue (slug), question, priority (blocking|required|optional).

Return JSON only:
{
  "understanding": string,
  "clientQuestion": string,
  "matterType": string,
  "topicId": string,
  "whatHappened": string,
  "jurisdiction": string,
  "locationHint": string,
  "decision": {
    "canProceed": boolean,
    "needsClarification": boolean,
    "clarificationQuestion": string | null
  },
  "confidence": {
    "matter": number,
    "researchPlan": number
  },
  "matterFrame": {
    "primaryIssues": [{ "slug": string, "confidence": number, "reason": string }],
    "secondaryIssues": [{ "slug": string, "confidence": number, "reason": string }],
    "parties": [{ "id": string, "role": string, "label": string }],
    "capacities": [{ "partyId": string, "capacity": string, "appliesToEvents": string[], "confidence": number }],
    "relationships": [{ "partyA": string, "partyB": string, "type": string, "appliesToEvents": string[], "confidence": number }],
    "events": [{
      "id": string, "type": string, "description": string, "dateApprox": string,
      "participants": string[], "relationships": string[], "supportsIssues": string[],
      "disputed": boolean, "confidence": number
    }],
    "objectives": string[],
    "concepts": string[],
    "exclusions": string[],
    "ambiguities": [{
      "question": string, "whyItMatters": string, "materiality": "low"|"medium"|"high",
      "affectsIssues": string[], "affectsRetrieval": boolean, "blocking": boolean
    }],
    "resolutionStatus": "resolved"|"partially_resolved"|"insufficient_facts"|"jurisdiction_uncertain"|"relationship_uncertain",
    "retrievalScope": string[]
  },
  "researchPlan": {
    "retrievalScopes": string[],
    "queries": string[],
    "requiredPropositions": [{
      "id": string, "issue": string, "question": string, "priority": "blocking"|"required"|"optional"
    }]
  },
  "helpIntent": {
    "practiceAreas": string[],
    "freeHelpTypes": string[]
  }
}`

/**
 * Single frontier call — matter_resolution.
 * @param {{ latestText: string, session?: object }} opts
 */
export async function runMatterResolutionAgent({ latestText, session = {} } = {}) {
  const text = String(latestText || '').trim()
  if (text.length < 8) {
    return heuristicResolution(text, session)
  }

  const { apiKey } = openRouterConfig()
  if (!apiKey) {
    return heuristicResolution(text, session)
  }

  const heuristic = understandBriefHeuristic(text, session)
  const taxonomyHint = resolveTaxonomyFromStory({
    latestText: text,
    clientQuestion: heuristic.clientQuestion || '',
    understanding: heuristic.understanding || '',
  })

  const user = JSON.stringify(
    {
      latestText: text,
      heuristicHint: {
        topicId: heuristic.topicId,
        matterType: heuristic.matterType,
        taxonomySlug: taxonomyHint.taxonomySlug,
        taxonomyCandidates: (taxonomyHint.candidates || []).slice(0, 5),
      },
      priorSession: {
        matterType: session.matterType,
        whatHappened: session.whatHappened,
        events: (session.events || []).slice(0, 8),
      },
    },
    null,
    2,
  )

  const content = await chatJson({
    system: MATTER_RESOLUTION_SYSTEM,
    user,
    temperature: 0.2,
    purpose: 'matter_resolution',
    caller: 'matter-resolution-agent',
  })

  const data = parseJsonContent(content)
  if (!data || !Array.isArray(data.matterFrame?.primaryIssues) || !data.matterFrame.primaryIssues.length) {
    return heuristicResolution(text, session)
  }

  return normalizeMatterResolutionPayload(data, { latestText: text, session, source: 'llm' })
}
