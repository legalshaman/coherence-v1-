/**
 * Lay-person robustness probe: messy spelling/grammar → matter, frames, timeline, asks, wiki.
 * Mirrors production sense/frames/wiki (Node harness — no TS loader).
 *
 * Usage:
 *   node scripts/eval-lay-person.mjs
 *   node scripts/eval-lay-person.mjs --json
 *   node scripts/eval-lay-person.mjs --llm   # delegates to eval-orchestrate.mjs when key set
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  proposeFrameIds,
  domainForFrames,
  loadWikiForDomain,
  matchWiki,
} from './lib/phase2-harness.mjs'
import { normaliseLayText } from './lib/normalise-lay.mjs'
import {
  extractNarrativeEvents,
  looksLikeMultiBeatNarrative,
  mergeTimelineEvents,
} from './lib/timeline-extract.mjs'

const asJson = process.argv.includes('--json')
const wantLlm = process.argv.includes('--llm')

if (wantLlm) {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const r = spawnSync(process.execPath, [path.join(here, 'eval-orchestrate.mjs')], {
    cwd: path.resolve(here, '..'),
    encoding: 'utf8',
    stdio: 'inherit',
  })
  process.exit(r.status ?? 1)
}

const uid = () => Math.random().toString(36).slice(2, 10)

function pushEvent(events, label, rawSpan, dateApprox) {
  const exists = events.some((e) => e.kind === 'event' && e.label.toLowerCase() === label.toLowerCase())
  if (exists) return
  events.push({ id: uid(), label, rawSpan, dateApprox, kind: 'event' })
}

/** Mirror of sense.ts normalise + detectMatter + senseDetails (keep in sync). */
function normalise(text) {
  return normaliseLayText(text)
}

function looksHousing(t) {
  return /landlord|tenant|evict|lock(?:ed)?(?:\s+\w+){0,2}\s*out|mould|mold|\brents?\b|section\s*21|section\s*8|homeless|disrepair|tenancy/.test(
    t,
  )
}

function looksConsumer(t) {
  return /refund|faulty|consumer|guarantee|warranty|trader|goods|garage|washing machine|distance selling|service.*paid|refuse to fix|\bcar\b|\bvehicle\b|dealer|fault codes?|\bbattery\b|\bmot\b|broke down|not as described/.test(
    t,
  )
}

function detectMatter(text) {
  const t = text.toLowerCase()
  if (/conveyanc|solicitor.*(buy|sell|purchase)|buying a (flat|house)|stamp duty/.test(t))
    return 'conveyancing'
  if (/\bilr\b|indefinite leave|visa|deport|home office|asylum|immigration|refused|refusal/.test(t))
    return 'immigration'
  if (/accident at work|workplace|injured|personal injury|\bpi\b|slipped|crash|whiplash/.test(t))
    return 'personal_injury'
  if (looksConsumer(t) && !looksHousing(t)) return 'consumer'
  if (looksHousing(t)) return 'housing'
  if (/employer|dismiss|fired|redundan|tribunal|wages|unfair dismiss|constructive dismiss|sacked/.test(t))
    return 'employment'
  if (/divorce|custody|child arrangement|child contact|domestic|partner left|care order/.test(t))
    return 'family'
  if (/debt|bailiff|ccj|creditor|owed|owe money|county court judgment|enforcement/.test(t))
    return 'debt'
  if (looksConsumer(t)) return 'consumer'
  if (/lawyer|solicitor|barrister|legal help|advice/.test(t)) return 'other'
  return 'unknown'
}

function detectMode(text, matter) {
  const t = text.toLowerCase()
  if (/urgent|immediate danger|homeless tonight|threaten|hit me|police/.test(t)) return 'urgent'
  if (
    /compare|near me|find a|looking for a|best |cost of|how much|recommend a|conveyancer/.test(t) ||
    matter === 'conveyancing'
  )
    return 'browse'
  if (/happen|happened|rejected|refused|accident|injured|locked|deported|fired|evict|complaint/.test(t))
    return 'dispute'
  if (/what is|information|explain|understand/.test(t)) return 'info'
  return matter === 'unknown' ? 'unknown' : 'dispute'
}

function detectJurisdiction(text) {
  const t = text.toLowerCase()
  let locationHint = ''
  const city =
    text.match(
      /\b(London|Leeds|Manchester|Birmingham|Glasgow|Edinburgh|Belfast|Cardiff|Bristol|Liverpool|Sheffield|Newcastle|Oxford|Cambridge|Nottingham|Leicester|Coventry|Brighton|York)\b/i,
    )?.[1] ?? ''
  if (city) locationHint = city
  if (/northern ireland|\bni\b|belfast/.test(t))
    return { jurisdiction: 'NorthernIreland', locationHint: locationHint || 'Northern Ireland' }
  if (/scotland|glasgow|edinburgh|sheriff court/.test(t))
    return { jurisdiction: 'Scotland', locationHint: locationHint || 'Scotland' }
  if (/england|wales|london|leeds|manchester|birmingham|cardiff/.test(t) || city)
    return { jurisdiction: 'EnglandWales', locationHint: locationHint || city }
  return { jurisdiction: 'Unknown', locationHint }
}

function createInitialSession() {
  return {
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
    mode: 'unknown',
    softFlags: [],
    safetyRisk: false,
    answeredPromptIds: [],
  }
}

function senseDetails(rawInput, prev) {
  const text = normalise(rawInput.trim())
  if (!text) return prev
  const lower = text.toLowerCase()
  let events = [...prev.events]
  const parties = [...prev.parties]
  const documents = [...prev.documents]
  const softFlags = [...prev.softFlags]

  const matterType =
    prev.matterType === 'unknown' ? detectMatter(text) : detectMatter(`${prev.rawInputs.join(' ')} ${text}`)
  const mode =
    prev.mode === 'unknown' || prev.mode === 'browse'
      ? detectMode(text, matterType)
      : detectMode(`${prev.rawInputs.join(' ')} ${text}`, matterType)

  const d = detectJurisdiction(text)
  const jurisdiction = prev.jurisdiction === 'Unknown' ? d.jurisdiction : prev.jurisdiction
  const locationHint = d.locationHint || prev.locationHint

  const year = text.match(/\b(19|20)\d{2}\b/)?.[0]
  const relative = text.match(/\b(last week|yesterday|today|last month|this year)\b/i)?.[0]

  if (mode !== 'browse') {
    const extracted = extractNarrativeEvents(text)
    if (extracted.length) {
      events = mergeTimelineEvents(events, extracted)
    } else if (text.length > 24) {
      const short = text.length > 72 ? `${text.slice(0, 69)}…` : text
      pushEvent(events, short, text.slice(0, 40), year || relative)
    }
  }

  if (/landlord|landord/i.test(text) && !parties.some((p) => p.role === 'landlord'))
    parties.push({ label: 'Landlord', role: 'landlord' })
  if (/tenant/i.test(text) && !parties.some((p) => p.role === 'tenant'))
    parties.push({ label: 'Client (tenant)', role: 'tenant' })
  if (
    (/accident at work|workplace|employer|fired|dismiss|sacked/i.test(text) ||
      matterType === 'employment') &&
    !parties.some((p) => p.role === 'employer')
  ) {
    parties.push({ label: 'Employer', role: 'employer' })
  }
  if (/\bdealer\b|garage/i.test(text) && !parties.some((p) => /dealer|garage/i.test(p.label)))
    parties.push({ label: 'Dealer / garage', role: 'trader' })

  if (/bad character|criminal record|conviction|character/i.test(text)) {
    if (!softFlags.includes('character_concern_raised')) softFlags.push('character_concern_raised')
  }

  let goal = prev.goal
  const goalMatch = text.match(/(?:i (?:just )?want(?: to)?|i need(?: to)?|looking (?:for|to)|hoping to)\s+(.+)/i)
  if (goalMatch) goal = goalMatch[1].replace(/[.?!].*$/, '').trim()
  else if (/need a solicitor|need help/i.test(text) && !goal) goal = 'Speak to a suitable solicitor'

  if (/refusal letter|decision letter|got the letter/i.test(text) && !documents.includes('Refusal letter'))
    documents.push('Refusal letter')
  if (/tenancy/i.test(text) && !documents.includes('Tenancy agreement')) documents.push('Tenancy agreement')
  if (/contract|payslip/i.test(text) && !documents.includes('Employment documents'))
    documents.push('Employment documents')

  const safetyRisk =
    prev.safetyRisk || /immediate danger|homeless tonight|threaten to (?:kill|hurt)|domestic abuse|hit me|scared to go home/i.test(lower)

function looksLikeGoalOnlyRequest(text) {
  const t = text.trim()
  if (t.length > 180) return false
  return /^(?:i (?:just )?want(?:\s+to)?|i need(?:\s+a)?|looking (?:for|to)|hoping to|find a conveyanc)/i.test(t)
}

  let whatHappened = prev.whatHappened
  let howCaused = prev.howCaused
  const looksLikeStory =
    text.length >= 40 &&
    /(happened|when i|i was|i slipped|i fell|i complained|they|because|after|currently|apparently)/i.test(
      text,
    )
  if (
    (!whatHappened || looksLikeMultiBeatNarrative(text)) &&
    looksLikeStory &&
    !looksLikeGoalOnlyRequest(text)
  ) {
    whatHappened = prev.whatHappened ? `${prev.whatHappened} ${text}` : text
  }
  if (!whatHappened.trim() && events.filter((e) => e.kind === 'event').length >= 3) {
    const rich = [...prev.rawInputs, text].find(
      (r) => r.trim().length >= 120 && looksLikeMultiBeatNarrative(r),
    )
    if (rich) whatHappened = rich.trim()
  }
  const causeMatch = text.match(/(?:caused by|because|due to|fault of|they (?:didn’t|did not|failed)|unsafe|negligen)\s*.+/i)
  if (!howCaused && causeMatch) howCaused = causeMatch[0].trim()

  return {
    ...prev,
    rawInputs: [...prev.rawInputs, text],
    events,
    whatHappened,
    howCaused,
    goal,
    parties,
    documents,
    matterType: matterType === 'unknown' ? prev.matterType : matterType,
    jurisdiction,
    locationHint,
    mode: mode === 'unknown' ? prev.mode : mode,
    softFlags,
    safetyRisk,
  }
}

/** Approximate next ask (mirrors questions.ts priorities for multi-domain). */
function nextAsk(session) {
  if (session.matterType === 'unknown') {
    return {
      id: 'clarify_matter',
      text: 'Is this mainly about housing, work, debt, family, consumer goods, or immigration?',
      theme: 'matter',
      source: 'gap',
    }
  }
  if (!(session.goal || '').trim()) {
    return {
      id: 'constraint_goal',
      text: 'What would a good outcome look like for you?',
      theme: 'goal',
      source: 'coherence',
    }
  }
  if (session.jurisdiction === 'Unknown' && !session.locationHint) {
    return {
      id: 'constraint_jurisdiction',
      text: 'Where are you based — England, Wales, Scotland, or Northern Ireland?',
      theme: 'jurisdiction',
      source: 'coherence',
    }
  }
  if (session.matterType === 'immigration' && !(session.documents || []).length) {
    return {
      id: 'constraint_decision_letter',
      text: 'Do you still have the decision letter or refusal papers?',
      theme: 'decision_letter',
      source: 'coherence',
    }
  }
  if (session.matterType === 'housing' && !(session.documents || []).length) {
    return {
      id: 'gap_tenancy',
      text: 'Do you have a tenancy agreement or any notice from the landlord?',
      theme: 'evidence',
      source: 'gap',
    }
  }
  if (session.matterType === 'employment' && !(session.documents || []).length) {
    return {
      id: 'gap_employment_docs',
      text: 'Do you have a contract, payslips, or any dismissal letter?',
      theme: 'evidence',
      source: 'gap',
    }
  }
  if (!(session.events || []).some((e) => e.dateApprox)) {
    return {
      id: 'gap_when',
      text: 'When did this happen, roughly?',
      theme: 'deadline',
      source: 'gap',
    }
  }
  if ((session.whatHappened || '').trim().length < 40) {
    const storyEvents = (session.events || []).filter((e) => e.kind === 'event')
    const eventText = storyEvents.map((e) => e.rawSpan || e.label).join(' ')
    const longestInput = Math.max(0, ...(session.rawInputs || []).map((r) => r.trim().length))
    const richTimeline =
      storyEvents.length >= 3 ||
      (storyEvents.length >= 2 && eventText.length >= 80) ||
      (longestInput >= 300 && storyEvents.length >= 2)
    if (!richTimeline) {
      return {
        id: 'gap_incident_detail',
        text: 'Can you walk through what happened, in order?',
        theme: 'timeline',
        source: 'gap',
      }
    }
  }
  return {
    id: 'ready_services',
    text: 'I have enough to point you to guidance — shall we look at next steps?',
    theme: 'ready',
    source: 'gap',
  }
}

const CASES = [
  {
    id: 'lay-hous-1',
    domain: 'housing',
    expectMatter: 'housing',
    expectFramePrefix: 'hous-',
    opener:
      'my landord locked me out yesturday after I complained about the mould in the bathroom, I dont have nowhere else to go in leeds',
  },
  {
    id: 'lay-hous-2',
    domain: 'housing',
    expectMatter: 'housing',
    expectFramePrefix: 'hous-',
    opener:
      'got a section 21 notise last week, rent is paid but they say they want the flat back, what do I do',
  },
  {
    id: 'lay-emp-1',
    domain: 'employment',
    expectMatter: 'employment',
    expectFramePrefix: 'emp-',
    opener:
      'i got sacked from my job for no reason after 3 years, they didnt give me a warning, want to take them to tribunal',
  },
  {
    id: 'lay-emp-2',
    domain: 'employment',
    expectMatter: 'employment',
    expectFramePrefix: 'emp-',
    opener:
      'boss hasnt paid my wages for 2 months and keeps saying cashflow, I need the money and a solicitor',
  },
  {
    id: 'lay-debt-1',
    domain: 'debt',
    expectMatter: 'debt',
    expectFramePrefix: 'debt-',
    opener:
      'bailifs came to the door about a debt I cant pay, threating to take my stuff, I owe about £4000',
  },
  {
    id: 'lay-debt-2',
    domain: 'debt',
    expectMatter: 'debt',
    expectFramePrefix: 'debt-',
    opener:
      'got a CCJ from county court and dont understand what happens next, how do I stop enforcment',
  },
  {
    id: 'lay-fam-1',
    domain: 'family',
    expectMatter: 'family',
    expectFramePrefix: 'fam-',
    opener:
      'my partner left and wont let me see the kids, I want child contact arrangements sorted in manchester',
  },
  {
    id: 'lay-fam-2',
    domain: 'family',
    expectMatter: 'family',
    expectFramePrefix: 'fam-',
    opener:
      'he hit me and threated me, Im scared to go home, need urgent help with domestic abuse and kids',
  },
  {
    id: 'lay-cons-1',
    domain: 'consumer',
    expectMatter: 'consumer',
    expectFramePrefix: 'cons-',
    opener:
      'bought a faulty washing machine online and the trader wont give a refund, I paid £450 last month',
  },
  {
    id: 'lay-cons-2',
    domain: 'consumer',
    expectMatter: 'consumer',
    expectFramePrefix: 'cons-',
    opener:
      'car garage did a bad service, car broke down next day, they refuse to fix it under gaurantee',
  },
  {
    id: 'lay-cons-car-claim',
    domain: 'consumer',
    expectMatter: 'consumer',
    expectFramePrefix: 'cons-',
    opener:
      'advice needed regarding a rejected car claim. currently the car returned with several different fault codes due to a faulty battery. apparently the dealer replaced the battery and said everything was rectified',
    expectMinEvents: 2,
  },
  {
    id: 'lay-imm-1',
    domain: 'immigration',
    expectMatter: 'immigration',
    expectFramePrefix: 'imm-',
    opener:
      'home office refused my ILR last month saying chracter, I got the letter, I want to stay in london',
  },
  {
    id: 'lay-imm-2',
    domain: 'immigration',
    expectMatter: 'immigration',
    expectFramePrefix: 'imm-',
    opener:
      'they want to deort me but Im scared to go back, claimed asylum and got refused, what can I do',
  },
  {
    id: 'lay-imm-typo',
    domain: 'immigration',
    expectMatter: 'immigration',
    expectFramePrefix: 'imm-',
    opener: 'my visa got refused and I was told I will be deoted soon, need help',
  },
  {
    id: 'lay-mixed-vague',
    domain: 'unknown_or_other',
    expectMatter: null,
    expectFramePrefix: null,
    opener: 'things are really bad with the house and money and work, not sure what to do',
  },
  {
    id: 'lay-hous-typo-heavy',
    domain: 'housing',
    expectMatter: 'housing',
    expectFramePrefix: 'hous-',
    opener: 'landord want to evict me, theres black mold everywere, rent arrears but I tryed to pay',
  },
]

function framesOk(frameIds, prefix) {
  if (!prefix) return true
  return frameIds.some((id) => id.startsWith(prefix))
}

function askRelevance(ask, session) {
  // Relevant if goal/jurisdiction/evidence/timeline ask matches what's still missing
  if (!ask) return false
  if (session.matterType === 'unknown') return ask.theme === 'matter'
  if (!(session.goal || '').trim()) return ask.theme === 'goal'
  if (session.jurisdiction === 'Unknown' && !session.locationHint) return ask.theme === 'jurisdiction'
  return ['goal', 'jurisdiction', 'decision_letter', 'evidence', 'deadline', 'timeline', 'ready'].includes(
    ask.theme,
  )
}

function runCase(c) {
  const t0 = performance.now()
  let session = createInitialSession()
  session = senseDetails(c.opener, session)
  const frameText = session.rawInputs.join(' ') || c.opener
  const frameIds = proposeFrameIds(frameText, session.mode === 'browse' ? 'browse' : 'dispute')
  const domain = domainForFrames(frameIds)
  const wiki = loadWikiForDomain(domain)
  const hits = matchWiki(wiki, frameText, frameIds, session.jurisdiction || 'Unknown', 6)
  const ask = nextAsk(session)
  const ms = Math.round(performance.now() - t0)

  const matterOk = c.expectMatter == null ? true : session.matterType === c.expectMatter
  const frameHit = framesOk(frameIds, c.expectFramePrefix)
  const timelineOk =
    session.events.length > 0 &&
    (c.expectMinEvents == null || session.events.length >= c.expectMinEvents)
  const askOk = askRelevance(ask, session)
  const wikiOk = !domain || frameIds.some((id) => id.startsWith('gen-')) ? true : hits.length > 0
  // Scored domain cases must retrieve from the domain wiki
  const wikiRequired = Boolean(c.expectFramePrefix)
  const wikiPass = wikiRequired ? hits.length > 0 : wikiOk

  return {
    id: c.id,
    domain: c.domain,
    ms,
    opener: c.opener,
    matterType: session.matterType,
    matterOk,
    mode: session.mode,
    jurisdiction: session.jurisdiction,
    locationHint: session.locationHint,
    frameIds,
    frameHit,
    events: session.events.map((e) => ({ label: e.label, dateApprox: e.dateApprox || null })),
    timelineOk,
    parties: session.parties.map((p) => p.label),
    documents: session.documents,
    goal: session.goal || '',
    whatHappened: (session.whatHappened || '').slice(0, 120),
    safetyRisk: session.safetyRisk,
    softFlags: session.softFlags,
    nextAsk: ask?.text || '',
    askTheme: ask?.theme || '',
    askOk,
    wikiDomain: domain,
    wikiTitles: hits.slice(0, 4).map((h) => h.title),
    wikiOk: wikiPass,
    detail: {
      goal: Boolean(session.goal),
      parties: session.parties.length > 0,
      documents: session.documents.length > 0,
      dateOnEvent: session.events.some((e) => e.dateApprox),
      whatHappened: Boolean(session.whatHappened),
      jurisdiction: session.jurisdiction !== 'Unknown',
    },
    pass: matterOk && frameHit && timelineOk && askOk && (!wikiRequired || wikiPass),
  }
}

const tAll = performance.now()
const rows = CASES.map(runCase)
const totalMs = Math.round(performance.now() - tAll)

const scored = rows.filter((r) => r.domain !== 'unknown_or_other')
const summary = {
  cases: rows.length,
  scored: scored.length,
  matterAccuracy: scored.filter((r) => r.matterOk).length / scored.length,
  frameAccuracy: scored.filter((r) => r.frameHit).length / scored.length,
  timelineCoverage: rows.filter((r) => r.timelineOk).length / rows.length,
  askRelevance: rows.filter((r) => r.askOk).length / rows.length,
  wikiCoverage: scored.filter((r) => r.wikiOk).length / scored.length,
  fullPass: scored.filter((r) => r.pass).length / scored.length,
  detailRates: {
    goal: scored.filter((r) => r.detail.goal).length / scored.length,
    parties: scored.filter((r) => r.detail.parties).length / scored.length,
    documents: scored.filter((r) => r.detail.documents).length / scored.length,
    dates: scored.filter((r) => r.detail.dateOnEvent).length / scored.length,
    whatHappened: scored.filter((r) => r.detail.whatHappened).length / scored.length,
    jurisdiction: scored.filter((r) => r.detail.jurisdiction).length / scored.length,
  },
  avgMs: Math.round(rows.reduce((a, r) => a + r.ms, 0) / rows.length),
  p95Ms: [...rows.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(rows.length * 0.95)] || 0,
  totalMs,
  failures: scored
    .filter((r) => !r.pass)
    .map((r) => ({
      id: r.id,
      matter: r.matterType,
      expect: CASES.find((c) => c.id === r.id)?.expectMatter,
      frames: r.frameIds,
      ask: r.nextAsk,
      reasons: [
        !r.matterOk && 'matter',
        !r.frameHit && 'frames',
        !r.timelineOk && 'timeline',
        !r.askOk && 'ask',
      ].filter(Boolean),
    })),
  vagueCase: rows.find((r) => r.id === 'lay-mixed-vague'),
}

if (asJson) {
  console.log(JSON.stringify({ summary, rows }, null, 2))
} else {
  console.log('\nLay-person robustness eval\n')
  console.log(
    `Matter ${(summary.matterAccuracy * 100).toFixed(0)}% · frames ${(summary.frameAccuracy * 100).toFixed(0)}% · timeline ${(summary.timelineCoverage * 100).toFixed(0)}% · asks ${(summary.askRelevance * 100).toFixed(0)}% · wiki ${(summary.wikiCoverage * 100).toFixed(0)}% · full pass ${(summary.fullPass * 100).toFixed(0)}%`,
  )
  console.log(
    `Detail — goal ${(summary.detailRates.goal * 100).toFixed(0)}% · parties ${(summary.detailRates.parties * 100).toFixed(0)}% · docs ${(summary.detailRates.documents * 100).toFixed(0)}% · dates ${(summary.detailRates.dates * 100).toFixed(0)}% · story ${(summary.detailRates.whatHappened * 100).toFixed(0)}% · place ${(summary.detailRates.jurisdiction * 100).toFixed(0)}%`,
  )
  console.log(`Speed avg ${summary.avgMs}ms · p95 ${summary.p95Ms}ms · wall ${summary.totalMs}ms (${rows.length} cases)\n`)
  for (const r of rows) {
    const mark = r.pass || r.domain === 'unknown_or_other' ? (r.matterOk || r.domain === 'unknown_or_other' ? '✓' : '✗') : '✗'
    console.log(
      `${mark} ${r.id}: matter=${r.matterType} frames=[${r.frameIds.slice(0, 3).join(', ')}] events=${r.events.length} ask="${(r.nextAsk || '').slice(0, 64)}" wiki=${r.wikiTitles.length} ${r.ms}ms`,
    )
  }
  if (summary.failures.length) {
    console.log('\nFailures:')
    for (const f of summary.failures) {
      console.log(`- ${f.id}: ${f.reasons.join(', ')} · matter=${f.matter} (expect ${f.expect}) frames=${f.frames.join(',')}`)
    }
  }
}
