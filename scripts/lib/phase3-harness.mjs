/**
 * Phase 3 harness — mirrors src/lib/coherence.ts + frames for Node tests.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { matchWiki, proposeFrameIds, domainForFrames, loadWikiForDomain } from './phase2-harness.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '../..')

export function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

const FRAME_LABELS = {
  'imm-challenge': 'Challenge a visa / leave decision',
  'imm-settlement': 'Settlement / ILR / settled status',
  'imm-asylum': 'Asylum / protection',
  'imm-family': 'Family / partner route',
  'imm-return': 'Return / removal history',
  'imm-suitability': 'Suitability / character issues',
  'imm-adviser': 'Find a regulated immigration adviser',
  'imm-general': 'UK immigration status / application',
}

const FRAME_SCORES = {
  'imm-challenge': 90,
  'imm-settlement': 86,
  'imm-asylum': 88,
  'imm-family': 78,
  'imm-return': 82,
  'imm-suitability': 80,
  'imm-adviser': 70,
  'imm-general': 60,
}

const FRAME_TENSIONS = [
  ['imm-asylum', 'imm-settlement', 'Asylum / protection vs settlement-as-primary can pull apart'],
  ['imm-asylum', 'imm-adviser', 'Protection urgency vs directory-only framing'],
  ['imm-challenge', 'imm-adviser', 'Challenge pathway vs find-adviser-only'],
  ['imm-return', 'imm-settlement', 'Removal history vs settlement-as-primary'],
]

function sessionText(session) {
  return [
    ...(session.rawInputs || []),
    session.whatHappened || '',
    session.howCaused || '',
    session.goal || '',
    ...(session.events || []).map((e) => e.label || ''),
    ...(session.documents || []),
    ...(session.softFlags || []),
  ]
    .join(' ')
    .toLowerCase()
}

function narrativeSupport(frameId, text) {
  const checks = {
    'imm-challenge': [[/refus|reject|appeal|review|tribunal/, 'Story mentions refusal / review / appeal']],
    'imm-settlement': [[/\bilr\b|indefinite leave|settlement|settled status/, 'Story centres on settlement / ILR']],
    'imm-asylum': [[/asylum|refugee|scared to go back|protect/, 'Story raises protection / fear of return']],
    'imm-family': [[/family|spouse|partner|child|join/, 'Story involves family / partner route']],
    'imm-return': [[/deport|remov|detain|return/, 'Story includes removal / return history']],
    'imm-suitability': [[/character|suitability|criminal|conviction/, 'Client raised character / suitability']],
    'imm-adviser': [[/adviser|solicitor|find|near me|regulated/, 'Immediate need may be finding regulated help']],
    'imm-general': [[/visa|immigration|home office|leave/, 'General immigration language present']],
  }
  const out = []
  for (const [re, reason] of checks[frameId] || []) {
    if (re.test(text)) out.push(reason)
  }
  return out
}

function unmetFor(frameId, session, text) {
  const unmet = []
  const push = (id, label, question) => unmet.push({ id, label, question })
  if (session.jurisdiction === 'Unknown' || !session.jurisdiction) {
    push('constraint_jurisdiction', 'UK nation not confirmed', 'Is this in England & Wales, Scotland, or Northern Ireland?')
  }
  if (!(session.goal || '').trim()) {
    push('constraint_goal', 'Desired outcome not stated', 'What would a good outcome look like for you?')
  }
  const thin =
    (session.events || []).length < 2 && (session.whatHappened || '').trim().length < 40
  if (thin) {
    push('constraint_timeline_thin', 'Timeline still thin', 'What happened next — can you add the key steps in order?')
  }
  if (
    (frameId === 'imm-challenge' || /refus|reject|decision/.test(text)) &&
    !/\b(20\d{2}|last month|this year|yesterday|january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(
      text,
    )
  ) {
    push('constraint_decision_date', 'Decision / refusal date unclear', 'When did you get the refusal or decision, roughly?')
  }
  if (frameId === 'imm-challenge' && !(session.documents || []).length && !/letter|notice|decision|refusal letter/.test(text)) {
    push('constraint_decision_letter', 'Decision letter / notice not named', 'Do you still have the refusal letter or decision notice?')
  }
  if (
    frameId === 'imm-settlement' &&
    !/\bilr\b|indefinite|settled|leave to remain|visa|years? in (the )?uk|lived here/.test(text)
  ) {
    push(
      'constraint_leave_status',
      'Current leave / time in UK unclear',
      'What leave do you have now, and roughly how long have you been in the UK?',
    )
  }
  if (frameId === 'imm-family' && !/spouse|partner|husband|wife|child|parent|sponsor|family/.test(text)) {
    push(
      'constraint_family_link',
      'UK family / sponsor link unclear',
      'Who in the UK are you joining or staying with — and what is your relationship?',
    )
  }
  if (
    frameId === 'imm-asylum' &&
    !/scared|afraid|asylum|refugee|persecut|harm|kill|torture|protect/.test(text)
  ) {
    push(
      'constraint_protection_basis',
      'Protection basis still thin',
      'What are you afraid would happen if you had to go back?',
    )
  }
  if (frameId === 'imm-return' && !/\b(20\d{2}|deported|removed)\b/.test(text)) {
    push(
      'constraint_removal_when',
      'Removal / deportation timing unclear',
      'When were you removed or deported, and where are you now?',
    )
  }
  if (frameId === 'imm-suitability' && !/character|suitability|criminal|conviction|offence|offense/.test(text)) {
    push(
      'constraint_character_detail',
      'Character / suitability allegation unclear',
      'What did the Home Office say about character or suitability?',
    )
  }
  return unmet
}

export function proposeFrames(text, limit = 5) {
  const t = String(text).toLowerCase()
  const ids = []
  const add = (id) => {
    if (!ids.includes(id)) ids.push(id)
  }
  if (/refus|reject|review|appeal|tribunal/.test(t)) add('imm-challenge')
  if (/\bilr\b|indefinite leave|settlement|settled status/.test(t)) add('imm-settlement')
  if (/asylum|refugee|scared to go back|protect/.test(t)) add('imm-asylum')
  if (/family|spouse|partner|child|join/.test(t)) add('imm-family')
  if (/deport|remov|detain|return/.test(t)) add('imm-return')
  if (/character|suitability|criminal|conviction/.test(t)) add('imm-suitability')
  if (/adviser|solicitor|find|near me|regulated/.test(t)) add('imm-adviser')
  if (ids.length === 0) add('imm-general')
  return ids.slice(0, limit).map((id) => ({
    id,
    label: FRAME_LABELS[id] || id,
    why: `Proposed for ${id}`,
    score: FRAME_SCORES[id] || 50,
  }))
}

export function sessionFromOpener(opener, extras = {}) {
  return {
    rawInputs: [opener],
    whatHappened: opener,
    howCaused: '',
    goal: extras.goal || '',
    events: extras.events || [{ id: 'e1', label: opener, kind: 'event' }],
    documents: extras.documents || [],
    softFlags: extras.softFlags || [],
    parties: [],
    jurisdiction: extras.jurisdiction || 'Unknown',
    matterType: 'immigration',
    mode: 'dispute',
    answeredPromptIds: extras.answeredPromptIds || [],
    locationHint: extras.locationHint || '',
    safetyRisk: false,
  }
}

/**
 * Local maximiser v1 (mirrors src/lib/coherence.ts).
 */
export function maximiseLocalCoherence(session, frames, candidates = [], limit = 3) {
  const text = sessionText(session)
  const fits = []

  for (const frame of frames) {
    const supports = narrativeSupport(frame.id, text)
    let wikiSupport = 0
    const wikiReasons = []
    const conflicts = []
    for (const c of candidates) {
      if (!(c.frameIds || []).includes(frame.id)) continue
      wikiSupport += c.kind === 'pathway' ? 1.4 : 1
      wikiReasons.push(`Wiki “${c.title}” supports frame`)
      for (const contra of c.contradictions || []) {
        if (contra.trim()) conflicts.push(`Wiki contradiction flag: ${contra}`)
      }
    }
    for (const [a, b, reason] of FRAME_TENSIONS) {
      if (frames.some((f) => f.id === a) && frames.some((f) => f.id === b)) {
        if (frame.id === a || frame.id === b) conflicts.push(reason)
      }
    }

    const proposal = Math.min(100, Math.max(0, frame.score))
    const narrative = Math.min(40, supports.length * 12 + (session.goal ? 5 : 0))
    const wiki = Math.min(30, wikiSupport * 8)
    const conflictPenalty = Math.min(25, conflicts.length * 4)
    const unmet = unmetFor(frame.id, session, text)
    const unmetPenalty = Math.min(20, unmet.length * 4)
    const fitScore = Math.round(
      Math.max(
        0,
        Math.min(
          100,
          proposal * 0.35 + narrative + wiki + (candidates.length ? 5 : 0) - conflictPenalty - unmetPenalty,
        ),
      ),
    )

    fits.push({
      frameId: frame.id,
      fitScore,
      supports: [...supports, ...wikiReasons],
      conflicts,
      unmetConstraints: unmet.map((u) => u.label),
      openQuestions: unmet.map((u) => u.question),
      unmetRules: unmet,
    })
  }

  fits.sort((a, b) => b.fitScore - a.fitScore)
  const top = fits.slice(0, limit)
  const ranked = top.map((f) => {
    const base = frames.find((x) => x.id === f.frameId)
    return {
      ...base,
      score: f.fitScore,
      fitScore: f.fitScore,
      unmetConstraints: f.unmetConstraints,
    }
  })

  const seen = new Set()
  const clarifierSuggestions = []
  for (const f of top) {
    for (const rule of f.unmetRules || []) {
      if (seen.has(rule.id)) continue
      if ((session.answeredPromptIds || []).includes(rule.id)) continue
      seen.add(rule.id)
      clarifierSuggestions.push({
        id: rule.id,
        text: rule.question,
        reason: `Unmet for ${f.frameId}: ${rule.label}`,
      })
      if (clarifierSuggestions.length >= 3) break
    }
    if (clarifierSuggestions.length >= 3) break
  }

  return { frames: ranked, fits: top, clarifierSuggestions }
}

export function runWithWiki(wiki, opener, extras = {}) {
  const session = sessionFromOpener(opener, extras)
  const frames = proposeFrames(opener + ' ' + (extras.goal || ''), 5)
  const hits = matchWiki(
    wiki,
    sessionText(session),
    frames.map((f) => f.id),
    session.jurisdiction === 'Unknown' ? 'EnglandWales' : session.jurisdiction,
    8,
  )
  const candidates = hits.map((h) => ({
    id: h.id,
    title: h.title,
    frameIds: h.frameIds || [],
    jurisdiction: h.jurisdiction,
    contradictions: h.contradictions || [],
    kind: h.kind,
    score: h.score,
  }))
  const without = maximiseLocalCoherence(session, frames, [], 3)
  const withWiki = maximiseLocalCoherence(session, frames, candidates, 3)
  return { session, frames, candidates, without, withWiki }
}

/**
 * Multi-domain mirror of src/lib/services.ts retrieveWithCoherence:
 * propose frames → probe wiki → maximiseLocalCoherence → re-retrieve from ranked frames.
 */
export function retrieveWithCoherence(session, limit = 8) {
  const text = sessionText(session)
  const frameIds = proposeFrameIds(text, session.mode || 'dispute').slice(0, 6)
  const frames = frameIds.map((id) => ({
    id,
    label: FRAME_LABELS[id] || id,
    why: `Proposed for ${id}`,
    score: FRAME_SCORES[id] || 65,
  }))

  const domains = [...new Set(frameIds.map((id) => domainForFrames(id)).filter(Boolean))]
  if (domains.length === 0 && session.matterType && session.matterType !== 'unknown') {
    const fallback = {
      consumer: 'consumer',
      immigration: 'immigration',
      housing: 'housing',
      employment: 'employment',
      debt: 'debt',
      family: 'family',
      crime: 'crime',
    }[session.matterType]
    if (fallback) domains.push(fallback)
  }

  const jurisdiction =
    session.jurisdiction && session.jurisdiction !== 'Unknown'
      ? session.jurisdiction
      : 'EnglandWales'

  const probeAll = []
  for (const domainId of domains) {
    const wiki = loadWikiForDomain(domainId)
    const ids = frameIds.length ? frameIds : [`${domainId.slice(0, 4)}-general`]
    for (const hit of matchWiki(wiki, text, ids, jurisdiction, limit)) {
      probeAll.push({ ...hit, domainId })
    }
  }
  probeAll.sort((a, b) => (b.score || 0) - (a.score || 0))

  const candidates = probeAll.slice(0, Math.max(limit, 8)).map((h) => ({
    id: h.id,
    title: h.title,
    frameIds: h.frameIds || [],
    jurisdiction: h.jurisdiction,
    contradictions: h.contradictions || [],
    kind: h.kind,
    score: h.score,
  }))

  const usableFrames =
    frames.length > 0
      ? frames
      : domains.map((d) => ({
          id: `${d === 'immigration' ? 'imm' : d.slice(0, 4)}-general`,
          label: d,
          why: 'Domain fallback',
          score: 55,
        }))

  const pass = maximiseLocalCoherence(session, usableFrames, candidates, 3)
  const rankedIds = (pass.frames || []).map((f) => f.id)
  const searchIds = rankedIds.length ? rankedIds : frameIds

  const hits = []
  const seen = new Set()
  for (const domainId of domains) {
    const wiki = loadWikiForDomain(domainId)
    for (const hit of matchWiki(wiki, text, searchIds, jurisdiction, limit)) {
      if (seen.has(hit.id)) continue
      seen.add(hit.id)
      hits.push({
        id: hit.id,
        title: hit.title,
        snippet: hit.snippet || hit.title,
        url: hit.primaryUrl || '',
        authority: hit.authority || 'secondary',
        dworkinKind: null,
        layer: 'coherence-wiki',
        frameIds: hit.frameIds || [],
        kind: hit.kind,
        score: (hit.score || 0) + 20,
        domainId,
      })
      if (hits.length >= limit) break
    }
    if (hits.length >= limit) break
  }

  return {
    frames: pass.frames || [],
    hits,
    clarifiers: pass.clarifierSuggestions || [],
    probeCount: candidates.length,
  }
}

export function fileContains(rel, patterns) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  return patterns.every((p) => (typeof p === 'string' ? src.includes(p) : p.test(src)))
}
