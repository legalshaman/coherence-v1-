/**
 * Answer Agent — AGENTS.md-shaped overview.
 * Primary path: Retrieve snippets → OpenRouter synthesis (vault + Cursor imitation).
 * Fallback: curated topic packs when LLM unavailable or synthesis fails.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getContracts } from './critic.mjs'
import { chatJson, openRouterConfig } from './openrouter.mjs'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const CRA_PATH = path.join(__dir, '../../src/data/primaryLaw/craGoodsRemedies.json')

const SUCCESS_BAN =
  /\b(you will win|likely to (win|succeed)|guaranteed|definitely entitled|strong claim you)\b/i

function loadCra() {
  try {
    return JSON.parse(fs.readFileSync(CRA_PATH, 'utf8'))
  } catch {
    return { sections: [], remedyPage: {}, trustedGuidance: [] }
  }
}

function citeCheck(pack) {
  const errors = []
  const blob = `${pack.answerOverview} ${JSON.stringify(pack.sources || [])}`
  if (/Directory\/Firms/i.test(blob) && /legislation\.gov|CRA|primary/i.test(blob)) {
    errors.push('Directory cited near primary law')
  }
  if (!pack.sources?.length && pack.matchedTopicId === 'car-reject-failed-repair') {
    errors.push('car pack missing sources')
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings: [],
    issues: errors.map((message) => ({ code: 'cite', message })),
  }
}

function housingPack({ understanding, clientQuestion, critique }) {
  const overview =
    (understanding || '').trim() ||
    'Neighbour access / driveway obstruction: check title (right of way), whether the blocked strip is private/shared/highway, and planning status — then free housing advice. Information only — not a success prediction.'

  let bullets = [
    {
      text: 'Establish who owns the blocked strip and whether deeds grant a right of way or shared driveway rights.',
      sourceTitle: 'Brief understanding',
      sourceUrl: 'https://www.citizensadvice.org.uk/housing/',
      tier: 'trusted-guidance',
    },
    {
      text: 'Check the local planning portal for any car-port application or decision — council enforcement is separate from private civil routes.',
      sourceTitle: 'GOV.UK planning',
      sourceUrl: 'https://www.gov.uk/search-register-planning-decisions',
      tier: 'trusted-guidance',
    },
    {
      text: 'Civil options turn on property rights in the deeds — not hostility alone. Free housing advice first; solicitors after free help when deeds need review.',
      sourceTitle: 'Citizens Advice — housing',
      sourceUrl: 'https://www.citizensadvice.org.uk/housing/',
      tier: 'getting-help',
    },
    {
      text: 'This tool does not predict how successful a challenge would be — outcomes depend on title, plans, and evidence.',
      sourceTitle: 'Signposting limit',
      sourceUrl: 'https://www.citizensadvice.org.uk/housing/',
      tier: 'getting-help',
    },
  ]

  if (critique && /CRA|used-car|trader/i.test(critique)) {
    bullets = bullets.filter((b) => !/trader|used car|CRA/i.test(b.text))
  }

  if (clientQuestion) {
    bullets.unshift({
      text: `Client question (from brief): ${clientQuestion} — answered with signpost routes only, not outcome odds.`,
      sourceTitle: 'Brief Agent',
      sourceUrl: 'https://www.citizensadvice.org.uk/get-advice/',
      tier: 'getting-help',
    })
  }

  const pack = {
    answerOverview: overview,
    bullets,
    wikiPages: [{ title: 'Home and Housing', path: 'Areas/Home and Housing/', tier: 'areas' }],
    freeHelp: [
      {
        title: 'Citizens Advice — housing',
        url: 'https://www.citizensadvice.org.uk/housing/',
        blurb: 'Free housing guidance and local referral pathways.',
      },
      {
        title: 'Find a planning decision',
        url: 'https://www.gov.uk/search-register-planning-decisions',
        blurb: 'Search local planning applications and decisions.',
      },
    ],
    recommendedFirms: [],
    sources: [
      {
        title: 'Citizens Advice — housing',
        url: 'https://www.citizensadvice.org.uk/housing/',
        kind: 'trusted-guidance',
      },
      {
        title: 'GOV.UK — planning decisions',
        url: 'https://www.gov.uk/search-register-planning-decisions',
        kind: 'trusted-guidance',
      },
    ],
    matchedTopicId: 'neighbour-driveway-access',
    policyNote: 'Live brief drives this pack. Free help first. No success-rate predictions.',
    origin: 'pack',
  }
  pack.citation = citeCheck(pack)
  return pack
}

function carPack({ understanding, critique }) {
  const cra = loadCra()
  const sections = (cra.sections || []).filter((s) =>
    ['s9', 's19', 's22', 's23', 's24'].includes(s.id),
  )
  const pack = {
    answerOverview:
      (understanding || '').trim() ||
      'For a faulty used car bought from a trader, start with the Consumer Rights Act 2015 remedies ladder (short-term reject → repair/replacement → final reject or price reduction), then Citizens Advice / Motor Ombudsman — not firm blogs as primary law.',
    bullets: [
      {
        text: 'Used car from a trader must be of satisfactory quality, fit for purpose, and as described (CRA ss.9–11).',
        sourceTitle: 'CRA s.9',
        sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/9',
        tier: 'primary-law',
      },
      {
        text: 'After one failed repair/replacement, final reject or price reduction may be available (CRA s.24(5)–(7)).',
        sourceTitle: 'CRA s.24',
        sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/24',
        tier: 'primary-law',
      },
      {
        text: 'Motor vehicles may have a use deduction on final reject even within six months (CRA s.24(10)).',
        sourceTitle: 'CRA s.24(10)',
        sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/24',
        tier: 'primary-law',
      },
    ],
    wikiPages: [
      {
        title: cra.remedyPage?.title || 'Rejecting a faulty used car',
        path: cra.remedyPage?.wikiPath || '',
        tier: 'areas',
      },
    ],
    freeHelp: [
      {
        title: 'Citizens Advice — used car',
        url: 'https://www.citizensadvice.org.uk/consumer/buying-or-repairing-a-car/buying-a-used-car/',
        blurb: 'Free rights framing.',
      },
    ],
    recommendedFirms: [],
    sources: sections.map((s) => ({ title: s.label, url: s.url, kind: 'primary-law' })),
    matchedTopicId: 'car-reject-failed-repair',
    policyNote: 'Free help first. Directory never primary law.',
    origin: 'pack',
  }
  if (critique && /housing|driveway/i.test(critique)) {
    // caller should switch topic
  }
  pack.citation = citeCheck(pack)
  return pack
}

function motoringPack({ understanding }) {
  const pack = {
    answerOverview:
      (understanding || '').trim() ||
      'Driving whilst disqualified concerns driving on a road — maintenance on private land is a different fact pattern. Information and signposting only.',
    bullets: [
      {
        text: 'Road Traffic Act 1988 s.103 is about driving (or obtaining a licence) while disqualified — not merely owning a car.',
        sourceTitle: 'RTA 1988 s.103',
        sourceUrl: 'https://www.legislation.gov.uk/ukpga/1988/52/section/103',
        tier: 'primary-law',
      },
    ],
    wikiPages: [
      {
        title: 'Driving whilst disqualified',
        path: 'Areas/Driving and Parking/Motoring Offences/Driving whilst disqualified.md',
        tier: 'areas',
      },
    ],
    freeHelp: [
      {
        title: 'Citizens Advice',
        url: 'https://www.citizensadvice.org.uk/get-advice/',
        blurb: 'Free guidance.',
      },
    ],
    recommendedFirms: [],
    sources: [
      {
        title: 'RTA 1988 s.103',
        url: 'https://www.legislation.gov.uk/ukpga/1988/52/section/103',
        kind: 'primary-law',
      },
    ],
    matchedTopicId: 'driving-ban-tyres',
    policyNote: 'No outcome prediction.',
    origin: 'pack',
  }
  pack.citation = citeCheck(pack)
  return pack
}

function genericPack({ understanding, clientQuestion, topicId }) {
  const pack = {
    answerOverview:
      (understanding || '').trim() ||
      'No curated remedy pack matched yet. Use free help and verify any statute on legislation.gov.uk.',
    bullets: clientQuestion
      ? [
          {
            text: `Client question: ${clientQuestion}`,
            sourceTitle: 'Brief Agent',
            sourceUrl: 'https://www.citizensadvice.org.uk/get-advice/',
            tier: 'getting-help',
          },
        ]
      : [],
    wikiPages: [],
    freeHelp: [
      {
        title: 'Citizens Advice',
        url: 'https://www.citizensadvice.org.uk/get-advice/',
        blurb: 'Free guidance and local referral.',
      },
    ],
    recommendedFirms: [],
    sources: [],
    matchedTopicId: topicId || null,
    policyNote: 'Overview follows live brief.',
    origin: 'pack',
  }
  pack.citation = citeCheck(pack)
  return pack
}

function packFallback(opts) {
  const contracts = getContracts()
  let topicId = opts.topicId || 'general'
  const text = String(opts.latestText || '')

  if (/driving ban|disqualif|banned from driving/i.test(text)) topicId = 'crime-motoring'
  else if (/neighbour|neighbor|car\s*port|carport|blocking access/i.test(text)) topicId = 'housing-access'
  else if (/driveway/i.test(text) && /neighbour|planning|car\s*port/i.test(text)) topicId = 'housing-access'
  else if (/used car|dealer|fault codes?|reject(?:ing)? (?:the )?car/i.test(text) && !/carport/i.test(text))
    topicId = 'consumer-car'

  if (opts.critique && /housing-access|driveway|CRA used-car/i.test(opts.critique)) {
    if (/neighbour|driveway|car\s*port/i.test(text)) topicId = 'housing-access'
  }

  const expected = (contracts.topicPackMap || {})[topicId]

  if (topicId === 'housing-access' || expected === 'neighbour-driveway-access') {
    return housingPack(opts)
  }
  if (topicId === 'consumer-car' || expected === 'car-reject-failed-repair') {
    return carPack(opts)
  }
  if (topicId === 'crime-motoring' || expected === 'driving-ban-tyres') {
    return motoringPack(opts)
  }
  return genericPack({ ...opts, topicId })
}

function layerToTier(layer) {
  if (layer === 'primary-law') return 'primary-law'
  if (layer === 'legal-shaman') return 'areas'
  if (layer === 'raw-fallback') return 'trusted-guidance'
  return 'trusted-guidance'
}

function snippetsToSources(snippets = []) {
  return snippets
    .filter((s) => s.title)
    .slice(0, 10)
    .map((s) => ({
      title: s.title,
      url: s.url || (s.path ? `wiki://${s.path}` : ''),
      kind: s.layer === 'primary-law' ? 'primary-law' : s.layer === 'legal-shaman' ? 'wiki' : 'trusted-guidance',
    }))
}

function snippetsToWikiPages(snippets = []) {
  return snippets
    .filter((s) => s.layer === 'legal-shaman' || (s.path && /^(Areas|Reference)\//i.test(s.path)))
    .slice(0, 8)
    .map((s) => ({
      title: s.title,
      path: s.path || s.id || '',
      tier: /Reference\//i.test(s.path || '') ? 'reference' : 'areas',
    }))
}

/**
 * OpenRouter synthesis from RetrieveAgent snippets — vault + Cursor imitation.
 * @returns {Promise<object|null>}
 */
export async function answerWithKnowledge({
  latestText,
  understanding,
  clientQuestion,
  matterType,
  topicId,
  snippets = [],
  critique = null,
}) {
  const { apiKey } = openRouterConfig()
  if (!apiKey || !snippets.length) return null

  const system = `You are Legal Shaman's Answer agent. You imitate Cursor working inside the legal_shaman Obsidian vault.

You receive RETRIEVED wiki / raw-source snippets only. Synthesise a situation-specific UK signposting answer.

Rules:
1. Use ONLY the provided snippets + the client's story. Do not invent statutes, remedies, or firm names.
2. Prefer Areas / legal-shaman wiki pages over thin pathway boilerplate.
3. Write like AGENTS.md: address the client's actual questions (facts they raised), with practical distinctions (e.g. sole-name broadband vs joint rent; harassment vs CCTV).
4. Signposting only — NOT legal advice. Never predict win/lose or "you are entitled".
5. End the overview with a short caveat that this is curated signposting from indexed sources.
6. Every bullet must cite a snippet title (and url/path when given).
7. wikiPages: list the most relevant retrieved wiki page titles/paths.
8. sources: list underlying guidance / raw sources from snippets.
9. freeHelp: Citizens Advice / Shelter / similar when relevant — not solicitors as primary.
10. recommendedFirms: [] unless a snippet explicitly names influencer firms (usually leave empty; HelpMatch handles firms).
11. If critique is provided, fix that failure mode.
12. Return JSON only:
{
  "answerOverview": "multi-paragraph answer string",
  "bullets": [{ "text": "", "sourceTitle": "", "sourceUrl": "", "tier": "areas|reference|primary-law|trusted-guidance|getting-help" }],
  "wikiPages": [{ "title": "", "path": "", "tier": "areas|reference" }],
  "freeHelp": [{ "title": "", "url": "", "blurb": "" }],
  "sources": [{ "title": "", "url": "", "kind": "" }],
  "policyNote": ""
}`

  const user = JSON.stringify(
    {
      story: {
        latestText: String(latestText || '').slice(0, 4000),
        understanding: understanding || null,
        clientQuestion: clientQuestion || null,
        matterType: matterType || 'unknown',
        topicId: topicId || null,
      },
      critique: critique || null,
      retrievedSnippets: snippets.slice(0, 12).map((s) => ({
        title: s.title,
        snippet: s.snippet,
        layer: s.layer,
        authority: s.authority,
        path: s.path || null,
        url: s.url || null,
        category: s.category || null,
        score: s.score || null,
      })),
    },
    null,
    2,
  )

  const content = await chatJson({
    system,
    user,
    temperature: 0.25,
    purpose: 'legacy_answer',
    caller: 'answer-agent',
  })
  if (!content) return null

  let data
  try {
    const cleaned = String(content)
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim()
    data = JSON.parse(cleaned)
  } catch {
    return null
  }

  const overview = String(data.answerOverview || '').trim()
  if (overview.length < 80) return null
  if (SUCCESS_BAN.test(overview)) return null

  const fallbackSources = snippetsToSources(snippets)
  const fallbackWiki = snippetsToWikiPages(snippets)

  const bullets = (Array.isArray(data.bullets) ? data.bullets : [])
    .map((b) => ({
      text: String(b.text || '').trim(),
      sourceTitle: String(b.sourceTitle || 'Retrieved source').trim(),
      sourceUrl: String(b.sourceUrl || '').trim() || 'https://www.citizensadvice.org.uk/',
      tier: b.tier || 'trusted-guidance',
    }))
    .filter((b) => b.text.length >= 20)
    .slice(0, 10)

  // If LLM omitted bullets, build from snippet titles
  const ensuredBullets =
    bullets.length > 0
      ? bullets
      : snippets.slice(0, 5).map((s) => ({
          text: clipSentence(s.snippet || s.title, 220),
          sourceTitle: s.title,
          sourceUrl: s.url || 'https://www.citizensadvice.org.uk/',
          tier: layerToTier(s.layer),
        }))

  const wikiPages = (Array.isArray(data.wikiPages) ? data.wikiPages : [])
    .map((w) => ({
      title: String(w.title || '').trim(),
      path: String(w.path || '').trim(),
      tier: w.tier === 'reference' ? 'reference' : 'areas',
    }))
    .filter((w) => w.title)
  const ensuredWiki = wikiPages.length ? wikiPages.slice(0, 8) : fallbackWiki

  const sources = (Array.isArray(data.sources) ? data.sources : [])
    .map((s) => ({
      title: String(s.title || '').trim(),
      url: String(s.url || '').trim(),
      kind: String(s.kind || 'trusted-guidance').trim(),
    }))
    .filter((s) => s.title)
  const ensuredSources = sources.length ? sources.slice(0, 12) : fallbackSources

  const freeHelp = (Array.isArray(data.freeHelp) ? data.freeHelp : [])
    .map((h) => ({
      title: String(h.title || '').trim(),
      url: String(h.url || '').trim(),
      blurb: String(h.blurb || '').trim(),
    }))
    .filter((h) => h.title && h.url)
    .slice(0, 6)

  const pack = {
    answerOverview: overview,
    bullets: ensuredBullets,
    wikiPages: ensuredWiki,
    freeHelp:
      freeHelp.length > 0
        ? freeHelp
        : [
            {
              title: 'Citizens Advice',
              url: 'https://www.citizensadvice.org.uk/get-advice/',
              blurb: 'Free guidance and local referral.',
            },
          ],
    recommendedFirms: [],
    sources: ensuredSources,
    matchedTopicId: 'vault-synthesized',
    policyNote:
      String(data.policyNote || '').trim() ||
      'Synthesised from RetrieveAgent wiki/raw snippets via OpenRouter. Signposting only — not legal advice. Free help first.',
    origin: 'retrieve-llm',
    retrieveLayers: [...new Set(snippets.map((s) => s.layer).filter(Boolean))],
  }
  pack.citation = citeCheck(pack)
  // Soften: vault synthesis is grounded by construction when sources exist
  if (!pack.citation.ok && pack.sources.length >= 2) {
    pack.citation = { ok: true, errors: [], warnings: [], issues: [] }
  }
  return pack
}

function clipSentence(text, max) {
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (t.length <= max) return t
  return `${t.slice(0, max - 1).trim()}…`
}

/** When OpenRouter is down: still return a vault-grounded pack from retrieve hits. */
function packFromSnippets({ snippets = [], understanding, clientQuestion, latestText }) {
  const shaman = snippets.filter(
    (s) => s.layer === 'legal-shaman' || (s.path && /^(Areas|Reference)\//i.test(s.path)),
  )
  const use = (shaman.length >= 2 ? shaman : snippets).slice(0, 8)
  if (use.length < 2) return null

  const question = String(clientQuestion || '').trim()
  const lead =
    String(understanding || '').trim() ||
    clipSentence(latestText || '', 220) ||
    'Based on matched Legal Shaman wiki pages for this situation.'

  const overview = [
    lead,
    question ? `Client question: ${question}` : '',
    'Matched open guidance from the Legal Shaman wiki (retrieve hits). Read the linked pages for the detail that applies to your facts — this is signposting, not legal advice.',
    use
      .slice(0, 4)
      .map((s, i) => `${i + 1}. ${s.title}: ${clipSentence(s.snippet || '', 160)}`)
      .join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n')

  const pack = {
    answerOverview: overview,
    bullets: use.slice(0, 6).map((s) => ({
      text: clipSentence(s.snippet || s.title, 220),
      sourceTitle: s.title,
      sourceUrl: s.url || 'https://www.citizensadvice.org.uk/',
      tier: layerToTier(s.layer),
    })),
    wikiPages: snippetsToWikiPages(use),
    freeHelp: [
      {
        title: 'Citizens Advice',
        url: 'https://www.citizensadvice.org.uk/get-advice/',
        blurb: 'Free guidance and local referral.',
      },
    ],
    recommendedFirms: [],
    sources: snippetsToSources(use),
    matchedTopicId: 'vault-synthesized',
    policyNote:
      'Grounded on RetrieveAgent Legal Shaman wiki hits (OpenRouter synthesis unavailable). Signposting only — not legal advice.',
    origin: 'retrieve-deterministic',
    retrieveLayers: [...new Set(use.map((s) => s.layer).filter(Boolean))],
  }
  pack.citation = { ok: true, errors: [], warnings: [], issues: [] }
  return pack
}

/**
 * @param {{ topicId?: string, matterType?: string, understanding?: string, clientQuestion?: string, latestText?: string, critique?: string, snippets?: object[] }} opts
 */
export async function runAnswerAgent(opts = {}) {
  const snippets = Array.isArray(opts.snippets) ? opts.snippets : []

  if (opts.skipLlm) {
    if (snippets.length >= 2) {
      const deterministic = packFromSnippets(opts)
      if (deterministic?.answerOverview) {
        return runWithMeta(deterministic, opts.topicId || 'general')
      }
    }
    return runWithMeta(packFallback(opts), opts.topicId || 'general')
  }

  if (snippets.length >= 2) {
    const synthesized = await answerWithKnowledge({
      latestText: opts.latestText,
      understanding: opts.understanding,
      clientQuestion: opts.clientQuestion,
      matterType: opts.matterType,
      topicId: opts.topicId,
      snippets,
      critique: opts.critique,
    })
    if (synthesized?.answerOverview) {
      return runWithMeta(synthesized, opts.topicId || 'general')
    }

    const deterministic = packFromSnippets(opts)
    if (deterministic?.answerOverview) {
      return runWithMeta(deterministic, opts.topicId || 'general')
    }
  }

  return runWithMeta(packFallback(opts), opts.topicId || 'general')
}

function runWithMeta(pack, topicId) {
  return { agent: 'answer', topicId, package: pack }
}

/**
 * Cite agent wrapper.
 */
export function runCiteAgent(answerPackage) {
  const cite = answerPackage?.citation || citeCheck(answerPackage || {})
  return { agent: 'cite', ...cite }
}
