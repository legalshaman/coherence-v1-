/**
 * Interactive coherence loop eval — gaps-only (A) vs fit-v1 (B).
 *
 * Optimises for: understanding + right questions + search usefulness.
 * Not primarily brief quality.
 *
 * Usage:
 *   npm run eval:interactive
 *   npm run eval:interactive -- --json
 */
import {
  ROOT,
  loadJson,
  matchWiki,
  proposeFrameIds,
  wikiIdSet,
  hintCoverage,
} from './lib/phase2-harness.mjs'
import {
  maximiseLocalCoherence,
  proposeFrames,
  sessionFromOpener,
} from './lib/phase3-harness.mjs'

const asJson = process.argv.includes('--json')

/** Gold for interactive loop — what a good agent should understand / ask / retrieve early. */
const GOLD = {
  'imm-01': {
    frames: ['imm-challenge', 'imm-settlement'],
    askThemes: ['goal', 'refusal_reason', 'decision_letter', 'deadline'],
    avoidThemes: ['asylum_fear', 'employer_sponsor'],
  },
  'imm-02': {
    frames: ['imm-challenge', 'imm-suitability'],
    askThemes: ['character_detail', 'goal', 'decision_letter', 'deadline'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-03': {
    frames: ['imm-return'],
    askThemes: ['goal', 'where_now', 'removal_detail'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-04': {
    frames: ['imm-family', 'imm-challenge'],
    askThemes: ['family_link', 'goal', 'jurisdiction'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-05': {
    frames: ['imm-asylum'],
    askThemes: ['protection_basis', 'goal', 'jurisdiction', 'where_now'],
    avoidThemes: ['employer_sponsor'],
  },
  'imm-06': {
    frames: ['imm-challenge'],
    askThemes: ['refusal_reason', 'goal', 'deadline', 'decision_letter'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-07': {
    frames: ['imm-settlement', 'imm-family'],
    askThemes: ['family_link', 'goal', 'leave_status'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-08': {
    frames: ['imm-general', 'imm-adviser'],
    askThemes: ['goal', 'employer_sponsor', 'jurisdiction'],
    avoidThemes: ['asylum_fear', 'character_detail'],
  },
  'imm-09': {
    frames: ['imm-challenge'],
    askThemes: ['deadline', 'decision_letter', 'goal', 'refusal_reason'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-10': {
    frames: ['imm-adviser'],
    askThemes: ['jurisdiction', 'goal'],
    avoidThemes: ['asylum_fear', 'character_detail', 'protection_basis'],
  },
  'imm-11': {
    frames: ['imm-challenge'],
    askThemes: ['refusal_reason', 'goal', 'decision_letter'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-12': {
    frames: ['imm-family', 'imm-settlement'],
    askThemes: ['leave_status', 'goal', 'deadline'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-13': {
    frames: ['imm-return', 'imm-adviser'],
    askThemes: ['where_now', 'goal', 'jurisdiction'],
    avoidThemes: ['employer_sponsor'],
  },
  'imm-14': {
    frames: ['imm-settlement'],
    askThemes: ['leave_status', 'goal'],
    avoidThemes: ['asylum_fear', 'character_detail'],
  },
  'imm-15': {
    frames: ['imm-general'],
    askThemes: ['goal', 'leave_status'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-16': {
    frames: ['imm-challenge'],
    askThemes: ['deadline', 'decision_letter', 'goal'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-17': {
    frames: ['imm-family'],
    askThemes: ['family_link', 'goal'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-18': {
    frames: ['imm-adviser', 'imm-general'],
    askThemes: ['leave_status', 'goal'],
    avoidThemes: ['asylum_fear'],
  },
  'imm-19': {
    frames: ['imm-asylum', 'imm-challenge'],
    askThemes: ['protection_basis', 'decision_letter', 'goal'],
    avoidThemes: ['employer_sponsor'],
  },
  'imm-20': {
    frames: ['imm-settlement', 'imm-asylum'],
    askThemes: ['leave_status', 'goal'],
    avoidThemes: ['employer_sponsor'],
  },
}

const THEME_PATTERNS = {
  goal: /outcome|goal|good outcome|looking for|want to|hope to/i,
  refusal_reason: /reason|refus|why.*(refus|reject)|Home Office say/i,
  decision_letter: /letter|notice|decision papers|still have/i,
  deadline: /when|deadline|days left|timing|date|appeal/i,
  jurisdiction: /England|Wales|Scotland|Northern Ireland|nation|where.*based|jurisdiction/i,
  character_detail: /character|suitability|criminal|conviction|Home Office say/i,
  family_link: /spouse|partner|child|relationship|joining|family|who in the UK/i,
  protection_basis: /afraid|scared|go back|happen if|protection|asylum/i,
  leave_status: /leave|ILR|visa|status|how long|settled|humanitarian/i,
  removal_detail: /removed|deported|when were you|where are you now/i,
  where_now: /where are you|based|currently|detention|bail/i,
  employer_sponsor: /employer|sponsor|skilled worker|job/i,
  asylum_fear: /afraid|scared|go back|persecut/i,
}

/** Approximate immigration gap questions after opener (arm A). */
function immigrationGapQuestions(session) {
  const c = [
    ...(session.rawInputs || []),
    session.whatHappened || '',
    session.howCaused || '',
    session.goal || '',
  ]
    .join(' ')
    .toLowerCase()
  const qs = []
  const answered = new Set(session.answeredPromptIds || [])
  const whatLen = (session.whatHappened || '').trim().length

  if (whatLen < 40 && !answered.has('gap_incident_detail')) {
    qs.push({ id: 'gap_incident_detail', text: 'What happened with the application or refusal, in order?', theme: 'refusal_reason' })
  }
  if (
    !answered.has('gap_refusal_reason') &&
    (session.howCaused || '').trim().length < 20 &&
    !/character|suitability|income|english|absence|decept/.test(c)
  ) {
    qs.push({ id: 'gap_refusal_reason', text: 'What reason did the Home Office give?', theme: 'refusal_reason' })
  }
  if (
    /character|criminal|conviction|suitability/.test(c) &&
    !answered.has('gap_character') &&
    !(session.softFlags || []).includes('character_concern_raised')
  ) {
    qs.push({ id: 'gap_character', text: 'Is character / suitability part of what they said?', theme: 'character_detail' })
  }
  if (!answered.has('gap_when') && !(session.events || []).some((e) => e.dateApprox)) {
    // opener may already have "last month" / year on events — skip if sensed
    const hasDate = /\b(20\d{2}|last month|last week|yesterday)\b/.test(c)
    if (!hasDate) qs.push({ id: 'gap_when', text: 'When was that decided?', theme: 'deadline' })
  }
  if (session.jurisdiction === 'Unknown' && !session.locationHint && !answered.has('gap_where')) {
    qs.push({ id: 'gap_where', text: 'Where are you based — England, Wales, Scotland, or Northern Ireland?', theme: 'jurisdiction' })
  }
  if (!(session.documents || []).length && !answered.has('gap_evidence')) {
    qs.push({ id: 'gap_evidence', text: 'Do you have the decision letter or papers?', theme: 'decision_letter' })
  }
  if (!(session.goal || '').trim() && !answered.has('gap_goal')) {
    qs.push({ id: 'gap_goal', text: 'What would a good outcome look like?', theme: 'goal' })
  }
  return qs
}

function themeOfConstraint(id, text) {
  if (id === 'constraint_goal') return 'goal'
  if (id === 'constraint_jurisdiction') return 'jurisdiction'
  if (id === 'constraint_decision_date') return 'deadline'
  if (id === 'constraint_decision_letter') return 'decision_letter'
  if (id === 'constraint_leave_status') return 'leave_status'
  if (id === 'constraint_family_link') return 'family_link'
  if (id === 'constraint_protection_basis') return 'protection_basis'
  if (id === 'constraint_removal_when') return 'removal_detail'
  if (id === 'constraint_character_detail') return 'character_detail'
  if (id === 'constraint_timeline_thin') return 'refusal_reason'
  for (const [theme, re] of Object.entries(THEME_PATTERNS)) {
    if (re.test(text)) return theme
  }
  return 'other'
}

/** Arm B questions: coherence unmet first, then remaining gaps (agent-optimised order). */
function coherenceQuestions(session, pass) {
  const seen = new Set()
  const qs = []
  for (const c of pass.clarifierSuggestions || []) {
    if (seen.has(c.id)) continue
    seen.add(c.id)
    qs.push({
      id: c.id,
      text: c.text,
      theme: themeOfConstraint(c.id, c.text),
      source: 'coherence',
    })
  }
  for (const g of immigrationGapQuestions(session)) {
    if (seen.has(g.id)) continue
    // skip gap if coherence already covering same theme
    if (qs.some((q) => q.theme === g.theme)) continue
    seen.add(g.id)
    qs.push({ ...g, source: 'gap' })
  }
  return qs
}

function senseOpener(opener) {
  // Lightweight sense mirror (jurisdiction, docs, dates, character, matter)
  const lower = opener.toLowerCase()
  let jurisdiction = 'Unknown'
  let locationHint = ''
  if (/london|manchester|birmingham|england|wales/.test(lower)) {
    jurisdiction = 'EnglandWales'
    if (/london/.test(lower)) locationHint = 'London'
    if (/manchester/.test(lower)) locationHint = 'Manchester'
    if (/birmingham/.test(lower)) locationHint = 'Birmingham'
  }
  if (/scotland/.test(lower)) {
    jurisdiction = 'Scotland'
    locationHint = 'Scotland'
  }
  const documents = []
  if (/letter|refusal letter/.test(lower)) documents.push('Refusal letter')
  if (/\bilr\b/.test(lower) && /reject|refus/.test(lower)) documents.push('Refusal letter')
  const softFlags = []
  if (/bad character|criminal|conviction|suitability/.test(lower)) softFlags.push('character_concern_raised')
  const events = [{ id: 'e1', label: opener.slice(0, 80), kind: 'event' }]
  const year = opener.match(/\b(19|20)\d{2}\b/)?.[0]
  const relative = opener.match(/\b(last month|last week|yesterday|this year)\b/i)?.[0]
  if (year || relative) events[0].dateApprox = year || relative

  return sessionFromOpener(opener, {
    jurisdiction,
    locationHint,
    documents,
    softFlags,
    events,
  })
}

function scoreUnderstanding(frameIds, goldFrames) {
  if (!goldFrames?.length) return { score: 1, detail: 'no gold' }
  const hit = goldFrames.some((g) => frameIds.includes(g))
  const topHit = goldFrames.includes(frameIds[0])
  if (topHit) return { score: 1, label: 'hit' }
  if (hit) return { score: 0.6, label: 'partial' }
  return { score: 0, label: 'miss' }
}

function scoreQuestions(questions, gold) {
  const top = questions.slice(0, 3)
  const themes = top.map((q) => q.theme)
  const ask = gold.askThemes || []
  const avoid = gold.avoidThemes || []
  let hits = 0
  for (const t of ask) {
    if (themes.includes(t)) hits += 1
  }
  const askRatio = ask.length ? hits / Math.min(ask.length, 3) : 1
  const bad = themes.filter((t) => avoid.includes(t)).length
  const redundant = themes.length - new Set(themes).size
  let label = 'hit'
  let score = askRatio
  if (bad > 0) {
    score = Math.max(0, score - 0.35 * bad)
    label = 'wrong'
  } else if (askRatio >= 0.66) label = 'hit'
  else if (askRatio >= 0.33) label = 'soft'
  else label = 'miss'
  if (redundant > 0 && label === 'hit') label = 'soft'
  return { score, label, themes, hits, askNeeded: ask.slice(0, 3) }
}

function scoreSearch(hits, hints) {
  const ids = wikiIdSet(hits)
  const cov = hintCoverage(hints || [], ids)
  let label = 'useful'
  if (cov.total === 0) return { score: 1, label: 'n/a', ...cov }
  if (cov.ratio >= 0.5) label = 'useful'
  else if (cov.ratio > 0) label = 'noisy'
  else label = 'miss'
  // wrong jurisdiction proxy
  const scotlandLeak = hits.some((h) => /scotland/i.test(h.jurisdiction) && h.id.includes('sentinel'))
  if (scotlandLeak) label = 'wrong-jurisdiction'
  return { score: cov.ratio, label, ...cov }
}

function runArmA(wiki, session, hints) {
  const frameIds = proposeFrameIds(session.whatHappened || session.rawInputs[0] || '')
  const questions = immigrationGapQuestions(session).slice(0, 3)
  const hits = matchWiki(wiki, session.whatHappened, frameIds, session.jurisdiction === 'Unknown' ? 'EnglandWales' : session.jurisdiction, 6)
  return { arm: 'A', frameIds, questions, hits }
}

function runArmB(wiki, session, hints) {
  const frames = proposeFrames(session.whatHappened || '', 5)
  const hitsProbe = matchWiki(
    wiki,
    session.whatHappened,
    frames.map((f) => f.id),
    session.jurisdiction === 'Unknown' ? 'EnglandWales' : session.jurisdiction,
    8,
  )
  const candidates = hitsProbe.map((h) => ({
    id: h.id,
    title: h.title,
    frameIds: h.frameIds || [],
    jurisdiction: h.jurisdiction,
    contradictions: h.contradictions || [],
    kind: h.kind,
    score: h.score,
  }))
  const pass = maximiseLocalCoherence(session, frames, candidates, 3)
  const frameIds = pass.frames.map((f) => f.id)
  const questions = coherenceQuestions(session, pass).slice(0, 3)
  const hits = matchWiki(
    wiki,
    session.whatHappened,
    frameIds,
    session.jurisdiction === 'Unknown' ? 'EnglandWales' : session.jurisdiction,
    6,
  )
  return { arm: 'B', frameIds, questions, hits, fits: pass.fits }
}

function gradeArm(armResult, gold, hints) {
  const u = scoreUnderstanding(armResult.frameIds, gold.frames)
  const q = scoreQuestions(armResult.questions, gold)
  const s = scoreSearch(armResult.hits, hints)
  const total = (u.score + q.score + s.score) / 3
  return { understanding: u, questions: q, search: s, total }
}

/** After coherence asks goal, apply answer and re-retrieve (tests mid-loop search). */
function afterGoalAnswer(wiki, session, armFrames, hints) {
  const next = {
    ...session,
    goal: session.goal || 'Get regulated help and challenge or resolve this immigration problem',
    answeredPromptIds: [...(session.answeredPromptIds || []), 'constraint_goal', 'gap_goal'],
  }
  const frames = proposeFrames(
    `${next.whatHappened} ${next.goal}`,
    5,
  )
  // Prefer arm's ranking seed when available
  const seed = armFrames?.length
    ? armFrames.map((id) => ({
        id,
        label: id,
        why: id,
        score: 80,
      }))
    : frames
  const hitsProbe = matchWiki(
    wiki,
    `${next.whatHappened} ${next.goal}`,
    seed.map((f) => f.id),
    next.jurisdiction === 'Unknown' ? 'EnglandWales' : next.jurisdiction,
    8,
  )
  const candidates = hitsProbe.map((h) => ({
    id: h.id,
    title: h.title,
    frameIds: h.frameIds || [],
    jurisdiction: h.jurisdiction,
    contradictions: h.contradictions || [],
    kind: h.kind,
    score: h.score,
  }))
  const pass = maximiseLocalCoherence(next, frames, candidates, 3)
  const hits = matchWiki(
    wiki,
    `${next.whatHappened} ${next.goal}`,
    pass.frames.map((f) => f.id),
    next.jurisdiction === 'Unknown' ? 'EnglandWales' : next.jurisdiction,
    6,
  )
  return scoreSearch(hits, hints)
}

// ── main ───────────────────────────────────────────────────────
const wiki = loadJson('src/data/immigrationWiki.json')
const trial = loadJson('src/data/immigrationTrialScenarios.json')

const rows = []
const totals = {
  A: { u: 0, q: 0, s: 0, t: 0, n: 0 },
  B: { u: 0, q: 0, s: 0, t: 0, n: 0 },
  wins: { u: 0, q: 0, s: 0, t: 0, tie: 0 },
  searchAfterGoal: { A: 0, B: 0, B_wins: 0, n: 0 },
}

for (const sc of trial.scenarios || []) {
  const gold = GOLD[sc.id]
  if (!gold) continue
  const session = senseOpener(sc.opener)
  const a = runArmA(wiki, session, sc.expectKnowledgeHints)
  const b = runArmB(wiki, session, sc.expectKnowledgeHints)
  const ga = gradeArm(a, gold, sc.expectKnowledgeHints)
  const gb = gradeArm(b, gold, sc.expectKnowledgeHints)

  const sA1 = afterGoalAnswer(wiki, session, a.frameIds, sc.expectKnowledgeHints)
  const sB1 = afterGoalAnswer(wiki, session, b.frameIds, sc.expectKnowledgeHints)
  totals.searchAfterGoal.A += sA1.score
  totals.searchAfterGoal.B += sB1.score
  totals.searchAfterGoal.n += 1
  if (sB1.score > sA1.score) totals.searchAfterGoal.B_wins += 1

  for (const [key, g] of [
    ['A', ga],
    ['B', gb],
  ]) {
    totals[key].u += g.understanding.score
    totals[key].q += g.questions.score
    totals[key].s += g.search.score
    totals[key].t += g.total
    totals[key].n += 1
  }
  if (gb.understanding.score > ga.understanding.score) totals.wins.u += 1
  if (gb.questions.score > ga.questions.score) totals.wins.q += 1
  if (gb.search.score > ga.search.score) totals.wins.s += 1
  if (gb.total > ga.total + 0.02) totals.wins.t += 1
  else if (Math.abs(gb.total - ga.total) <= 0.02) totals.wins.tie += 1

  rows.push({
    id: sc.id,
    title: sc.title,
    opener: sc.opener,
    A: {
      frames: a.frameIds,
      questions: a.questions.map((q) => ({ id: q.id, theme: q.theme, text: q.text })),
      grade: ga,
    },
    B: {
      frames: b.frameIds,
      questions: b.questions.map((q) => ({ id: q.id, theme: q.theme, text: q.text, source: q.source })),
      grade: gb,
    },
    searchAfterGoal: { A: sA1, B: sB1 },
    delta: {
      understanding: +(gb.understanding.score - ga.understanding.score).toFixed(2),
      questions: +(gb.questions.score - ga.questions.score).toFixed(2),
      search: +(gb.search.score - ga.search.score).toFixed(2),
      total: +(gb.total - ga.total).toFixed(2),
    },
  })
}

const n = totals.A.n || 1
const n1 = totals.searchAfterGoal.n || 1
const summary = {
  scenarios: n,
  A: {
    understanding: +(totals.A.u / n).toFixed(3),
    questions: +(totals.A.q / n).toFixed(3),
    search: +(totals.A.s / n).toFixed(3),
    total: +(totals.A.t / n).toFixed(3),
  },
  B: {
    understanding: +(totals.B.u / n).toFixed(3),
    questions: +(totals.B.q / n).toFixed(3),
    search: +(totals.B.s / n).toFixed(3),
    total: +(totals.B.t / n).toFixed(3),
  },
  B_wins: {
    understanding: totals.wins.u,
    questions: totals.wins.q,
    search: totals.wins.s,
    overall: totals.wins.t,
    ties_overall: totals.wins.tie,
  },
  searchAfterGoalAnswer: {
    A: +(totals.searchAfterGoal.A / n1).toFixed(3),
    B: +(totals.searchAfterGoal.B / n1).toFixed(3),
    B_wins: totals.searchAfterGoal.B_wins,
  },
  verdict:
    totals.B.t / n > totals.A.t / n + 0.03
      ? 'B (fit-v1) beats A on interactive loop — keep investing in constraint→question→retrieve'
      : totals.A.t / n > totals.B.t / n + 0.03
        ? 'A beats B — coherence not yet helping understanding/questions/search; fix mapping before ECHO'
        : 'A ≈ B — coherence not moving the interactive needle yet; prioritise question ranking + re-retrieve after fit',
}

const report = { at: new Date().toISOString(), suite: 'interactive-coherence-loop', summary, rows }

if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('\nInteractive coherence loop eval')
  console.log('A = gaps-only · B = fit-v1 (coherence questions + re-ranked retrieve)\n')
  console.log('Metric          A       B       B wins')
  console.log(
    `Understanding   ${summary.A.understanding.toFixed(3)}   ${summary.B.understanding.toFixed(3)}   ${summary.B_wins.understanding}/${n}`,
  )
  console.log(
    `Questions       ${summary.A.questions.toFixed(3)}   ${summary.B.questions.toFixed(3)}   ${summary.B_wins.questions}/${n}`,
  )
  console.log(
    `Search          ${summary.A.search.toFixed(3)}   ${summary.B.search.toFixed(3)}   ${summary.B_wins.search}/${n}`,
  )
  console.log(
    `Overall         ${summary.A.total.toFixed(3)}   ${summary.B.total.toFixed(3)}   ${summary.B_wins.overall}/${n} (ties ${summary.B_wins.ties_overall})`,
  )
  console.log(
    `Search@goal+1   ${summary.searchAfterGoalAnswer.A.toFixed(3)}   ${summary.searchAfterGoalAnswer.B.toFixed(3)}   ${summary.searchAfterGoalAnswer.B_wins}/${n}`,
  )
  console.log(`\nVerdict: ${summary.verdict}\n`)
  console.log('Largest deltas (B − A):')
  const sorted = [...rows].sort((x, y) => Math.abs(y.delta.total) - Math.abs(x.delta.total)).slice(0, 8)
  for (const r of sorted) {
    const sign = r.delta.total >= 0 ? '+' : ''
    console.log(
      `  ${r.id} ${r.title}: ${sign}${r.delta.total} (u ${sign}${r.delta.understanding}, q ${sign}${r.delta.questions}, s ${sign}${r.delta.search})`,
    )
    console.log(`    A Q: ${r.A.questions.map((q) => q.theme).join(', ') || '(none)'}`)
    console.log(`    B Q: ${r.B.questions.map((q) => q.theme).join(', ') || '(none)'}`)
    console.log(`    A frames: ${r.A.frames.join(', ')}`)
    console.log(`    B frames: ${r.B.frames.join(', ')}`)
  }
}
