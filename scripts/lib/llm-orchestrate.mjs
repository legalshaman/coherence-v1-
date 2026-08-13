/**
 * OpenRouter timeline + knowledge-grounded ask orchestration (Node / Vite middleware).
 */
import { chatJson, openRouterConfig } from './openrouter.mjs'
import { retrieveKnowledge } from './knowledge-retrieve.mjs'
import { retrieveWithCoherence } from './phase3-harness.mjs'
import { understandBriefWithLlm, isFreshBrief } from './brief-agent.mjs'

const ADVICE_BAN =
  /\b(you should sue|you have a (strong|good) claim|i advise|legal advice|you will win|definitely entitled)\b/i

const WALKTHROUGH_BAN =
  /walk through what happened|need the purchase story|describe (the|what) happened in order|can you walk through/i

function parseJsonContent(content) {
  if (!content) return null
  try {
    const cleaned = content.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()
    return JSON.parse(cleaned)
  } catch {
    return null
  }
}

function clip(text, max = 72) {
  const t = String(text || '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  return `${t.slice(0, max - 1).trim()}…`
}

/**
 * LLM understands the story: classify matter, build timeline, list open uncertainties.
 * @param {object} session
 * @param {string} latestText
 */
export async function compileTimelineWithLlm(session, latestText) {
  const system = `You are the intake understanding engine for UK legal triage (information + signpost only — NOT a solicitor, NOT legal advice).

Your job:
1. UNDERSTAND what the client is asking and what has happened.
2. CLASSIFY the matter from meaning (not keyword traps).
3. Build an ordered TIMELINE of factual beats.
4. List OPEN UNCERTAINTIES that would change advice pathways (facts only — not legal conclusions).
   - suggestedAsk must request a concrete observable fact about what the client did or will do
     (e.g. sit in driver's seat? engine on? move the car?). Never ask \"what does [legal phrase] mean?\".

Classification rules:
- matterType: consumer | housing | employment | debt | family | immigration | crime | personal_injury | other | unknown
- Driving ban / disqualification / \"in charge of a vehicle\" / motoring offences → crime (NOT consumer just because a car appears).
- Faulty goods / trader refund / warranty purchase dispute → consumer.
- Prefer the client's live question (\"Am I allowed to…?\") when classifying goal.

Timeline rules:
- 4–20 ordered factual beats. Keep client wording in rawSpan.
- label: short concrete label (max ~78 chars).
- Skip forum noise (\"thanks\", \"advice needed\", \"has anyone…\").

Return JSON only:
{
  "understanding": string,
  "clientQuestion": string,
  "matterType": string,
  "matterConfidence": number,
  "frameHints": string[],
  "goal": string,
  "mode": "dispute"|"info"|"browse"|"urgent",
  "events": [{ "label": string, "rawSpan": string, "dateApprox"?: string, "actors"?: string[] }],
  "whatHappened": string,
  "parties"?: [{ "label": string, "role"?: string }],
  "documents"?: string[],
  "jurisdiction"?: string,
  "locationHint"?: string,
  "howCaused"?: string,
  "openUncertainties": [{ "id": string, "whyItMatters": string, "suggestedAsk": string }]
}`

  const user = JSON.stringify(
    {
      latestText,
      prior: {
        matterType: session.matterType,
        jurisdiction: session.jurisdiction,
        locationHint: session.locationHint,
        goal: session.goal,
        whatHappened: session.whatHappened,
        events: (session.events || []).slice(0, 30).map((e) => ({
          label: e.label,
          rawSpan: e.rawSpan,
          dateApprox: e.dateApprox,
        })),
        parties: session.parties,
        documents: session.documents,
        recentInputs: (session.rawInputs || []).slice(-3),
        answeredPromptIds: session.answeredPromptIds || [],
      },
    },
    null,
    2,
  )

  const content = await chatJson({
    system,
    user,
    temperature: 0.2,
    purpose: 'legacy_timeline',
    caller: 'llm-orchestrate.timeline',
  })
  const data = parseJsonContent(content)
  if (!data || !Array.isArray(data.events) || data.events.length === 0) return null

  const events = data.events
    .map((e) => ({
      label: clip(String(e.label || e.rawSpan || '').trim(), 78),
      rawSpan: String(e.rawSpan || e.label || '').trim(),
      dateApprox: e.dateApprox ? String(e.dateApprox).trim() : undefined,
      actors: Array.isArray(e.actors) ? e.actors.map(String) : undefined,
    }))
    .filter((e) => e.label.length >= 8 && e.rawSpan.length >= 8)
    .slice(0, 24)

  if (events.length < 2 && String(latestText || '').length > 200) return null

  const openUncertainties = Array.isArray(data.openUncertainties)
    ? data.openUncertainties
        .map((u, i) => ({
          id: String(u.id || `u${i}`),
          whyItMatters: String(u.whyItMatters || '').trim(),
          suggestedAsk: String(u.suggestedAsk || '').trim(),
        }))
        .filter((u) => u.suggestedAsk.length >= 12)
        .slice(0, 5)
    : []

  const frameHints = Array.isArray(data.frameHints)
    ? data.frameHints.map((f) => String(f).trim()).filter(Boolean).slice(0, 5)
    : []

  return {
    events,
    whatHappened: String(data.whatHappened || latestText || '').trim(),
    understanding: data.understanding ? String(data.understanding).trim() : undefined,
    clientQuestion: data.clientQuestion ? String(data.clientQuestion).trim() : undefined,
    matterConfidence:
      typeof data.matterConfidence === 'number' ? data.matterConfidence : undefined,
    frameHints,
    openUncertainties,
    goal: data.goal ? String(data.goal).trim() : undefined,
    mode: data.mode ? String(data.mode).trim() : undefined,
    parties: Array.isArray(data.parties)
      ? data.parties
          .map((p) => ({ label: String(p.label || '').trim(), role: p.role ? String(p.role) : undefined }))
          .filter((p) => p.label)
      : [],
    documents: Array.isArray(data.documents)
      ? data.documents.map((d) => String(d).trim()).filter(Boolean)
      : [],
    matterType: data.matterType ? String(data.matterType) : undefined,
    jurisdiction: data.jurisdiction ? String(data.jurisdiction) : undefined,
    locationHint: data.locationHint ? String(data.locationHint) : undefined,
    howCaused: data.howCaused ? String(data.howCaused).trim() : undefined,
  }
}

/**
 * @param {object} opts
 */
export async function askWithKnowledge({
  session,
  timeline,
  snippets,
  clarifiers = [],
  heuristicPrompt = null,
}) {
  const system = `You write ONE follow-up question for UK legal triage intake (information + signpost only — NOT a solicitor, NOT legal advice).

You already have an LLM UNDERSTANDING of the story and timeline. Use that.

Rules:
1. Ask the single highest-value FACT still open — prefer openUncertainties.suggestedAsk when it asks for a concrete fact.
2. Prefer concrete act facts (who sat where, engine on/off, car moved?, compressor only?) over definitional questions ("what does X mean?").
3. Ground in the timeline and clientQuestion.
4. Use knowledge snippets only when ON-TOPIC. Ignore CRA/consumer/credit-card noise for crime/motoring.
5. reason: cite understanding + on-topic snippet title if available; else "Grounded on timeline understanding".
6. Do NOT re-ask the whole story. Do NOT ask jurisdiction first when the story is rich and the client asked a clear legality question.
7. Never give legal advice or conclusions.
8. kind open|closed. Closed: 2–5 options matching the exact missing fact.
9. Return JSON only: { "id", "text", "kind", "reason", "options": [{ "id", "label", "value" }] }`

  const matter = timeline?.matterType || session.matterType
  const filteredSnippets =
    matter === 'crime'
      ? snippets.filter(
          (s) =>
            !/consumer rights|faulty goods|cra s\.|credit card|insolvency|refund|washing machine|energy bill/i.test(
              `${s.title} ${s.snippet || ''}`,
            ),
        )
      : snippets
  const useSnippets = filteredSnippets.length ? filteredSnippets : snippets.slice(0, 3)

  const user = JSON.stringify(
    {
      understanding: {
        summary: timeline?.understanding || null,
        clientQuestion: timeline?.clientQuestion || null,
        matterType: matter,
        matterConfidence: timeline?.matterConfidence ?? null,
        frameHints: timeline?.frameHints || [],
        goal: timeline?.goal || session.goal,
        openUncertainties: timeline?.openUncertainties || [],
      },
      timeline: {
        whatHappened: timeline?.whatHappened || session.whatHappened,
        events: (timeline?.events || session.events || []).slice(0, 20),
        parties: timeline?.parties?.length ? timeline.parties : session.parties,
        documents: timeline?.documents?.length ? timeline.documents : session.documents,
        jurisdiction: timeline?.jurisdiction || session.jurisdiction,
        answeredPromptIds: session.answeredPromptIds || [],
      },
      knowledgeSnippets: useSnippets.map((s) => ({
        title: s.title,
        snippet: s.snippet,
        layer: s.layer,
        dworkinKind: s.dworkinKind,
        authority: s.authority,
        url: s.url,
      })),
      clarifierSuggestions: clarifiers,
      heuristic_prompt: heuristicPrompt
        ? { id: heuristicPrompt.id, text: heuristicPrompt.text, reason: heuristicPrompt.reason }
        : null,
    },
    null,
    2,
  )

  const content = await chatJson({
    system,
    user,
    temperature: 0.3,
    purpose: 'legacy_ask',
    caller: 'llm-orchestrate.ask',
  })
  const data = parseJsonContent(content)
  if (!data?.text) return null

  const text = String(data.text).trim()
  if (text.length < 12 || text.length > 360) return null
  if (ADVICE_BAN.test(text)) return null

  const eventCount = (timeline?.events || session.events || []).length
  const storyLen = String(timeline?.whatHappened || session.whatHappened || '').length
  if ((eventCount >= 3 || storyLen >= 120) && WALKTHROUGH_BAN.test(text)) return null

  // Rich legality story → reject jurisdiction-only asks
  if (
    (eventCount >= 5 || storyLen >= 200) &&
    /england.*wales|scotland|northern ireland|where are you based|which (nation|jurisdiction)/i.test(text) &&
    !/engine|seat|tyre|tire|driveway|move the car|compressor|ignition/i.test(text)
  ) {
    return null
  }

  const kind = data.kind === 'closed' ? 'closed' : 'open'
  const options = (Array.isArray(data.options) ? data.options : [])
    .map((o, i) => ({
      id: o.id || `orch-${i}`,
      label: String(o.label || '').trim(),
      value: String(o.value || o.label || '').trim(),
    }))
    .filter((o) => o.label && o.value)
    .slice(0, 6)

  if (kind === 'closed' && options.length < 2) return null

  const reason = String(data.reason || '').trim()
  const citesKnowledge =
    useSnippets.length === 0 ||
    useSnippets.some((s) => reason.toLowerCase().includes(String(s.title).toLowerCase().slice(0, 24))) ||
    /wiki|highway|motoring|driving|guidance|pathway|timeline/i.test(reason)

  return {
    id: String(data.id || heuristicPrompt?.id || 'orchestrated_ask'),
    text,
    kind,
    reason: citesKnowledge
      ? reason || `Grounded on timeline understanding`
      : `Grounded on timeline understanding. ${reason}`.trim(),
    options,
  }
}

/**
 * Full orchestrate: timeline → coherence retrieve (+ Dworkin tags) → ask.
 * @returns {Promise<null | { timeline, snippets, prompt, model, coherence }>}
 */
export async function orchestrateIntake({
  session,
  latestText,
  clarifiers = [],
  heuristicPrompt = null,
  frameIds = [],
}) {
  const { apiKey, model } = openRouterConfig()
  if (!apiKey) return null

  const timeline = await compileTimelineWithLlm(session, latestText)
  // Prefer Brief Agent when this paste is a fresh dispute (avoids stale car/CRA prior)
  const fresh = isFreshBrief(latestText, session)
  const brief = fresh || !timeline ? await understandBriefWithLlm(latestText, session) : null
  const useBrief = brief && (fresh || !timeline)

  const effective = useBrief
    ? {
        events: brief.events,
        whatHappened: brief.whatHappened,
        understanding: brief.understanding,
        clientQuestion: brief.clientQuestion,
        matterConfidence: brief.matterConfidence,
        frameHints: brief.frameHints,
        openUncertainties: brief.openUncertainties,
        goal: brief.goal,
        mode: brief.mode,
        parties: brief.parties,
        documents: brief.documents,
        matterType: brief.matterType,
        jurisdiction: brief.jurisdiction,
        locationHint: brief.locationHint,
        howCaused: brief.howCaused,
        topicId: brief.topicId,
      }
    : timeline
      ? { ...timeline, topicId: undefined }
      : null

  if (!effective) return null

  // Soft safety net only when LLM left matter unknown/consumer on clear motoring
  if (
    (!effective.matterType || effective.matterType === 'unknown' || effective.matterType === 'consumer') &&
    /driving ban|disqualif|banned from driving|in charge of|in control of/i.test(latestText)
  ) {
    effective.matterType = 'crime'
  }
  // Car port / neighbour access must not stay consumer
  if (
    /neighbour|neighbor|driveway|car\s*port|carport|blocking access/i.test(latestText) &&
    effective.matterType === 'consumer'
  ) {
    effective.matterType = 'housing'
  }

  // Prefer LLM frame hints when present
  const llmFrameIds = (effective.frameHints || []).filter((id) => typeof id === 'string' && id.includes('-'))

  const priorCleared = Boolean(useBrief && brief?.freshBrief)
  const mergedSession = {
    ...session,
    whatHappened: effective.whatHappened || (priorCleared ? '' : session.whatHappened),
    howCaused: effective.howCaused || (priorCleared ? '' : session.howCaused),
    goal: effective.goal || session.goal,
    events: (effective.events || []).map((e, i) => ({
      id: `orch-${i}`,
      kind: 'event',
      label: e.label,
      rawSpan: e.rawSpan,
      dateApprox: e.dateApprox,
    })),
    parties: effective.parties?.length ? effective.parties : priorCleared ? [] : session.parties,
    documents: effective.documents?.length
      ? effective.documents
      : priorCleared
        ? []
        : session.documents,
    matterType:
      effective.matterType && effective.matterType !== 'unknown'
        ? effective.matterType
        : session.matterType || 'unknown',
    jurisdiction: effective.jurisdiction || session.jurisdiction || 'Unknown',
    locationHint: effective.locationHint || session.locationHint,
    mode:
      effective.mode === 'info' ||
      effective.mode === 'dispute' ||
      effective.mode === 'browse' ||
      effective.mode === 'urgent'
        ? effective.mode
        : session.mode,
    rawInputs: priorCleared
      ? [latestText].filter(Boolean)
      : [...(session.rawInputs || []), latestText].filter(Boolean),
    briefUnderstanding: effective.understanding,
    clientQuestion: effective.clientQuestion,
    topicId: effective.topicId,
  }

  const query = [
    effective.understanding,
    effective.clientQuestion,
    mergedSession.whatHappened,
    ...mergedSession.events.map((e) => `${e.label} ${e.rawSpan || ''}`),
    mergedSession.goal,
    latestText,
  ]
    .filter(Boolean)
    .join(' ')

  const matterType = mergedSession.matterType
  const coherence = retrieveWithCoherence(mergedSession, 8)
  const rankedFrameIds =
    llmFrameIds.length > 0
      ? llmFrameIds
      : (coherence.frames || []).map((f) => f.id).filter(Boolean).length > 0
        ? coherence.frames.map((f) => f.id)
        : frameIds

  const dworkinSnippets = retrieveKnowledge({
    query,
    matterType,
    frameIds: rankedFrameIds,
    limit: 8,
    taxonomySlug: session.taxonomySlug || effective.taxonomySlug || null,
  })

  // Coherence wiki hits first, then Dworkin-tagged guides / CRA / legal_shaman
  const snippets = []
  const seen = new Set()
  for (const hit of [...(coherence.hits || []), ...dworkinSnippets]) {
    const key = String(hit.title || hit.id || '')
      .toLowerCase()
      .slice(0, 48)
    if (!key || seen.has(key)) continue
    seen.add(key)
    snippets.push(hit)
    if (snippets.length >= 12) break
  }

  // Prefer LLM open-uncertainties as clarifiers when present
  const llmClarifiers = (effective.openUncertainties || []).map((u) => ({
    id: u.id,
    text: u.suggestedAsk,
    reason: u.whyItMatters || 'LLM open uncertainty',
  }))
  const mergedClarifiers =
    llmClarifiers.length > 0
      ? llmClarifiers
      : clarifiers?.length > 0
        ? clarifiers
        : coherence.clarifiers || []

  const prompt = await askWithKnowledge({
    session: mergedSession,
    timeline: effective,
    snippets,
    clarifiers: mergedClarifiers,
    heuristicPrompt,
  })

  if (!prompt) {
    return {
      timeline: effective,
      snippets,
      prompt: null,
      model,
      coherence: { frames: coherence.frames, probeCount: coherence.probeCount },
    }
  }

  return {
    timeline: effective,
    snippets,
    prompt,
    model,
    coherence: { frames: coherence.frames, probeCount: coherence.probeCount },
  }
}
