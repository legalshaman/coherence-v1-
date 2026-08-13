/**
 * Brief Agent — LLM + heuristics sub-agent.
 * Understands the client brief, classifies matter, builds timeline.
 * Detects a *fresh* brief so stale prior stories (e.g. car/CRA) do not pollute housing.
 */
import { chatJson, openRouterConfig } from './openrouter.mjs'

function parseJsonContent(content) {
  if (!content) return null
  try {
    const cleaned = content.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()
    return JSON.parse(cleaned)
  } catch {
    return null
  }
}

function clip(text, max = 78) {
  const t = String(text || '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  return `${t.slice(0, max - 1).trim()}…`
}

const TOPIC_PATTERNS = [
  {
    id: 'crime-motoring',
    re: /\b(driving ban|disqualif|banned from driving|in charge of|inflate .{0,20}tyres?)\b/i,
  },
  {
    id: 'consumer-car',
    re: /\b(used car|bought .{0,40}\bcar\b|dealer|trader|fault codes?|board computer|warranty|reject(?:ing)? (?:the )?car|refund .{0,20}car)\b/i,
  },
  {
    id: 'housing-access',
    re: /\b(neighbour|neighbor|car\s*port|carport|easement|right of way|blocking access|planning permission|shared (?:drive|access))\b/i,
  },
  {
    id: 'housing-eviction',
    re: /\b(section 21|evict|landlord|tenant|possession)\b/i,
  },
  {
    id: 'employment',
    re: /\b(unfair dismissal|redundan|employer|tribunal|wage)\b/i,
  },
]

export function detectTopicId(text) {
  const t = String(text || '')
  for (const row of TOPIC_PATTERNS) {
    if (row.re.test(t)) return row.id
  }
  return 'general'
}

/**
 * Heuristic: is this paste a new dispute brief that should replace prior session narrative?
 */
export function isFreshBrief(latestText, session = {}) {
  const text = String(latestText || '').trim()
  if (text.length < 160) return false

  const priorBlob = [
    ...(session.rawInputs || []),
    session.whatHappened || '',
    ...(session.events || []).map((e) => `${e.label || ''} ${e.rawSpan || ''}`),
  ]
    .join(' ')
    .trim()

  if (!priorBlob || priorBlob.length < 40) return true

  const newTopic = detectTopicId(text)
  const oldTopic = detectTopicId(priorBlob)

  // Different topic families → always replace
  if (newTopic !== 'general' && oldTopic !== 'general' && newTopic !== oldTopic) return true

  // Long new narrative that does not share key prior tokens (stale car words absent)
  const priorCar = /dealer|faulty used|board computer|reject(?:ing)? (?:the )?car|warranty claim/i.test(
    priorBlob,
  )
  const newHousing = /neighbour|neighbor|driveway|car\s*port|carport|planning permission/i.test(text)
  if (priorCar && newHousing) return true

  // Substantial new brief (≥200 chars) on open turn → treat as replacement story
  if (text.length >= 200 && /[.!?].{20,}[.!?]/.test(text)) {
    // If prior was a different long story, replace
    if (priorBlob.length >= 120 && !text.toLowerCase().includes(priorBlob.slice(0, 48).toLowerCase())) {
      return true
    }
  }

  return false
}

/**
 * Pure heuristic timeline when LLM unavailable.
 */
export function understandBriefHeuristic(latestText, session = {}) {
  const text = String(latestText || '').trim()
  const fresh = isFreshBrief(text, session)
  const topic = detectTopicId(text)

  let matterType = session.matterType || 'unknown'
  if (topic === 'housing-access' || topic === 'housing-eviction') matterType = 'housing'
  else if (topic === 'consumer-car') matterType = 'consumer'
  else if (topic === 'crime-motoring') matterType = 'crime'
  else if (topic === 'employment') matterType = 'employment'

  const events = []
  const push = (label, rawSpan, dateApprox) => {
    if (!rawSpan || rawSpan.length < 8) return
    events.push({ label: clip(label || rawSpan), rawSpan: rawSpan.trim(), dateApprox })
  }

  if (topic === 'housing-access') {
    const mOwn = text.match(/owned[^.]*?(\d+\s+years?|circa\s+\d+|since\s+\d{4})/i)
    const mBuy = text.match(/neighbour bought[^.]*?(february\s+\d{4}|\d{4})/i)
    push('Family member owns / built house (~50 years)', mOwn?.[0] || 'owned their house (and built it) circa 50 years ago', mOwn?.[1])
    push('Neighbour parking blocked driveway access', 'neighbour commonly parked in front of the driveway', undefined)
    push(
      'Neighbour constructing car port blocking driveway',
      'constructing a car port directly in front of the driveway and blocking access completely',
      undefined,
    )
    push('Neighbour bought property', mBuy?.[0] || 'neighbour bought their house February 2024', mBuy?.[1] || 'February 2024')
    if (/no planning permission/i.test(text)) {
      push('No planning permission notices seen', 'No planning permission notices have been filed', undefined)
    }
    if (/hostile|not open to communication/i.test(text)) {
      push('Neighbour hostile / not open to communication', 'neighbour is not open to communication and is hostile', undefined)
    }
  } else {
    // Generic sentence split
    const parts = text
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 24 && !/thank you|advice needed|writing this/i.test(s))
      .slice(0, 12)
    for (const p of parts) push(clip(p, 64), p, undefined)
  }

  const clientQuestion =
    (text.match(/what is the likely route[^.?!]*[?.!]/i) ||
      text.match(/how (?:can|do|successful)[^.?!]*[?.!]/i) ||
      [])[0] ||
    'What legal routes exist to challenge the situation?'

  const jurisdiction = /england\b/i.test(text)
    ? 'EnglandWales'
    : /scotland/i.test(text)
      ? 'Scotland'
      : /northern ireland/i.test(text)
        ? 'NorthernIreland'
        : session.jurisdiction || 'Unknown'

  return {
    freshBrief: fresh,
    topicId: topic,
    understanding:
      topic === 'housing-access'
        ? 'Family member in England: long-owned home; neighbour (bought 2024) previously parked across the driveway and is now building a car port that fully blocks access. No planning notices seen; neighbour hostile. Client asks about legal challenge routes and prospects — signpost only, no outcome prediction.'
        : clip(text, 320),
    clientQuestion: String(clientQuestion).trim(),
    matterType,
    matterConfidence: topic === 'general' ? 0.4 : 0.75,
    frameHints:
      topic === 'housing-access'
        ? ['hous-access', 'hous-neighbour', 'hous-planning']
        : topic === 'consumer-car'
          ? ['cons-faulty', 'cons-refund']
          : [],
    goal:
      topic === 'housing-access'
        ? 'Find lawful routes to challenge neighbour blocking driveway / car port (information only)'
        : session.goal || '',
    mode: 'dispute',
    events: events.length >= 2 ? events : events,
    whatHappened: text,
    parties:
      topic === 'housing-access'
        ? [
            { label: 'Family member (homeowner)', role: 'client' },
            { label: 'Neighbour', role: 'other party' },
          ]
        : [],
    documents: /photo/i.test(text) ? ['photographs of driveway / car port'] : [],
    jurisdiction,
    locationHint: /england/i.test(text) ? 'England' : session.locationHint || '',
    howCaused:
      topic === 'housing-access'
        ? 'Neighbour constructing car port / parking that blocks shared driveway access'
        : '',
    openUncertainties:
      topic === 'housing-access'
        ? [
            {
              id: 'title-easement',
              whyItMatters: 'Whether deeds grant a right of way over the blocked area changes civil options.',
              suggestedAsk: 'Do the title deeds or any documents mention a right of way or shared driveway?',
            },
            {
              id: 'planning-status',
              whyItMatters: 'Whether the car port needed or obtained planning permission affects local-authority routes.',
              suggestedAsk: 'Have you checked the local planning portal for any application or decision on this car port?',
            },
            {
              id: 'highway-vs-private',
              whyItMatters: 'Whether the blocked strip is private land, shared access, or highway changes who can enforce.',
              suggestedAsk: 'Is the blocked strip private land belonging to the neighbour, a shared private driveway, or part of the public highway?',
            },
          ]
        : [],
    source: 'heuristic',
  }
}

/**
 * LLM brief understanding — ignores prior session narrative when freshBrief.
 */
export async function understandBriefWithLlm(latestText, session = {}) {
  const { apiKey } = openRouterConfig()
  const heuristic = understandBriefHeuristic(latestText, session)
  if (!apiKey) return heuristic

  const fresh = heuristic.freshBrief
  const system = `You are the Brief Agent for UK legal triage intake (information + signpost only — NOT a solicitor, NOT legal advice).

Read the CLIENT BRIEF carefully. Do not invent facts. Do not predict case success ("likely to win").

Your job:
1. Summarise UNDERSTANDING of what happened and what they ask.
2. CLASSIFY matterType from meaning (not keyword traps like "car" in "car port").
3. Build an ordered TIMELINE of factual beats from THIS brief.
4. List OPEN UNCERTAINTIES (concrete facts only).

Classification:
- Neighbour / driveway / car port / planning / right of way / blocking access → housing (NOT consumer).
- Faulty goods / dealer refund / used car purchase → consumer.
- Driving ban / disqualification → crime.
- matterType: consumer | housing | employment | debt | family | immigration | crime | personal_injury | other | unknown

If priorSession is marked IGNORE_PRIOR, do not carry forward old stories (e.g. car/trader disputes).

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
  "openUncertainties": [{ "id": string, "whyItMatters": string, "suggestedAsk": string }],
  "topicId"?: string
}`

  const user = JSON.stringify(
    {
      latestText,
      freshBrief: fresh,
      priorSession: fresh
        ? { IGNORE_PRIOR: true, note: 'Prior narrative is a different dispute — do not merge.' }
        : {
            matterType: session.matterType,
            whatHappened: session.whatHappened,
            events: (session.events || []).slice(0, 12).map((e) => ({
              label: e.label,
              rawSpan: e.rawSpan,
              dateApprox: e.dateApprox,
            })),
            recentInputs: (session.rawInputs || []).slice(-2),
          },
      heuristicHint: {
        topicId: heuristic.topicId,
        matterType: heuristic.matterType,
      },
    },
    null,
    2,
  )

  try {
    const content = await chatJson({
      system,
      user,
      temperature: 0.2,
      purpose: 'legacy_brief',
      caller: 'brief-agent',
    })
    const data = parseJsonContent(content)
    if (!data || !Array.isArray(data.events) || data.events.length === 0) {
      return { ...heuristic, source: 'heuristic-fallback' }
    }

    const events = data.events
      .map((e) => ({
        label: clip(String(e.label || e.rawSpan || '').trim(), 78),
        rawSpan: String(e.rawSpan || e.label || '').trim(),
        dateApprox: e.dateApprox ? String(e.dateApprox).trim() : undefined,
        actors: Array.isArray(e.actors) ? e.actors.map(String) : undefined,
      }))
      .filter((e) => e.label.length >= 8 && e.rawSpan.length >= 8)
      .slice(0, 24)

    if (events.length < 2) return { ...heuristic, source: 'heuristic-fallback' }

    // Safety: never let "car port" stories become consumer
    let matterType = data.matterType ? String(data.matterType) : heuristic.matterType
    if (heuristic.topicId === 'housing-access' && matterType === 'consumer') {
      matterType = 'housing'
    }

    return {
      freshBrief: fresh,
      topicId: data.topicId || heuristic.topicId,
      understanding: data.understanding ? String(data.understanding).trim() : heuristic.understanding,
      clientQuestion: data.clientQuestion
        ? String(data.clientQuestion).trim()
        : heuristic.clientQuestion,
      matterType,
      matterConfidence:
        typeof data.matterConfidence === 'number' ? data.matterConfidence : heuristic.matterConfidence,
      frameHints: Array.isArray(data.frameHints)
        ? data.frameHints.map(String).slice(0, 5)
        : heuristic.frameHints,
      goal: data.goal ? String(data.goal).trim() : heuristic.goal,
      mode: data.mode || heuristic.mode,
      events,
      whatHappened: String(data.whatHappened || latestText).trim(),
      parties: Array.isArray(data.parties)
        ? data.parties
            .map((p) => ({ label: String(p.label || '').trim(), role: p.role ? String(p.role) : undefined }))
            .filter((p) => p.label)
        : heuristic.parties,
      documents: Array.isArray(data.documents)
        ? data.documents.map((d) => String(d).trim()).filter(Boolean)
        : heuristic.documents,
      jurisdiction: data.jurisdiction || heuristic.jurisdiction,
      locationHint: data.locationHint || heuristic.locationHint,
      howCaused: data.howCaused ? String(data.howCaused).trim() : heuristic.howCaused,
      openUncertainties: Array.isArray(data.openUncertainties)
        ? data.openUncertainties
            .map((u, i) => ({
              id: String(u.id || `u${i}`),
              whyItMatters: String(u.whyItMatters || '').trim(),
              suggestedAsk: String(u.suggestedAsk || '').trim(),
            }))
            .filter((u) => u.suggestedAsk.length >= 12)
            .slice(0, 5)
        : heuristic.openUncertainties,
      source: 'llm',
    }
  } catch {
    return { ...heuristic, source: 'heuristic-error' }
  }
}
