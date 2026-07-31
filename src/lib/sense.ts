import type { Jurisdiction, MatterType, Mode, SessionState, TimelineEvent } from '../types'

const uid = () => Math.random().toString(36).slice(2, 10)

function pushEvent(events: TimelineEvent[], label: string, rawSpan?: string, dateApprox?: string) {
  const exists = events.some(
    (e) => e.kind === 'event' && e.label.toLowerCase() === label.toLowerCase(),
  )
  if (exists) return
  events.push({ id: uid(), label, rawSpan, dateApprox, kind: 'event' })
}

function detectMatter(text: string): MatterType {
  const t = text.toLowerCase()
  if (/conveyanc|solicitor.*(buy|sell|purchase)|buying a (flat|house)|stamp duty/.test(t))
    return 'conveyancing'
  if (/\bilr\b|indefinite leave|visa|deport|home office|asylum|immigration|refused|refusal/.test(t))
    return 'immigration'
  if (/accident at work|workplace|injured|personal injury|\bpi\b|slipped|crash|whiplash/.test(t))
    return 'personal_injury'
  if (/landlord|tenant|evict|lock(?:ed)? out|mould|mold|rent|section\s*21|section\s*8/.test(t))
    return 'housing'
  if (/employer|dismiss|fired|redundan|tribunal|wages|unfair dismiss/.test(t)) return 'employment'
  if (/divorce|custody|child arrangement|domestic|partner left/.test(t)) return 'family'
  if (/lawyer|solicitor|barrister|legal help|advice/.test(t)) return 'other'
  return 'unknown'
}

function detectMode(text: string, matter: MatterType): Mode {
  const t = text.toLowerCase()
  if (/urgent|immediate danger|homeless tonight|threaten|hit me|police/.test(t)) return 'urgent'
  if (
    /compare|near me|find a|looking for a|best |cost of|how much|recommend a|conveyancer/.test(t) ||
    matter === 'conveyancing'
  )
    return 'browse'
  if (
    /happen|happened|rejected|refused|accident|injured|locked|deported|fired|evict|complaint/.test(t)
  )
    return 'dispute'
  if (/what is|information|explain|understand/.test(t)) return 'info'
  return matter === 'unknown' ? 'unknown' : 'dispute'
}

function detectJurisdiction(text: string): { jurisdiction: Jurisdiction; locationHint: string } {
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

function normalise(text: string): string {
  return text
    .replace(/\bdeoted\b/gi, 'deported')
    .replace(/\bchracter\b/gi, 'character')
    .replace(/\bgor\b/gi, 'got')
    .replace(/\bilr\b/gi, 'ILR')
}

export function createInitialSession(): SessionState {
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

/** Heuristic detail sensing for Phase 1 (no API required). */
export function senseDetails(rawInput: string, prev: SessionState): SessionState {
  const text = normalise(rawInput.trim())
  if (!text) return prev

  const lower = text.toLowerCase()
  const events = [...prev.events]
  const parties = [...prev.parties]
  const documents = [...prev.documents]
  const softFlags = [...prev.softFlags]

  const matterType =
    prev.matterType === 'unknown' ? detectMatter(text) : detectMatter(`${prev.rawInputs.join(' ')} ${text}`)
  const mode =
    prev.mode === 'unknown' || prev.mode === 'browse'
      ? detectMode(text, matterType)
      : detectMode(`${prev.rawInputs.join(' ')} ${text}`, matterType)

  const { jurisdiction, locationHint } = (() => {
    const d = detectJurisdiction(text)
    return {
      jurisdiction: prev.jurisdiction === 'Unknown' ? d.jurisdiction : prev.jurisdiction,
      locationHint: d.locationHint || prev.locationHint,
    }
  })()

  // Dates
  const year = text.match(/\b(19|20)\d{2}\b/)?.[0]
  const relative = text.match(/\b(last week|yesterday|today|last month|this year)\b/i)?.[0]

  // Immigration signals
  if (/\bilr\b|indefinite leave/i.test(text)) {
    if (/appl(y|ied)/i.test(text)) pushEvent(events, 'Applied for ILR', 'ILR', year)
    if (/reject|refus/i.test(text)) {
      pushEvent(events, 'ILR application refused', 'rejected', year)
      if (!documents.includes('Refusal letter')) documents.push('Refusal letter')
    }
  }
  if (/deport/i.test(text)) pushEvent(events, 'Deportation', 'deported', year || relative)

  // PI / work
  if (/accident at work|workplace accident|injured at work/i.test(text)) {
    pushEvent(events, 'Workplace accident', rawInput.slice(0, 80), year || relative)
    if (!parties.some((p) => p.role === 'employer')) parties.push({ label: 'Employer', role: 'employer' })
  } else if (/accident|injured/i.test(text) && matterType === 'personal_injury') {
    pushEvent(events, 'Injury / accident', rawInput.slice(0, 80), year || relative)
  }

  // Housing
  if (/lock(?:ed)?\s*out/i.test(text)) pushEvent(events, 'Locked out of property', 'locked out', year)
  if (/mould|mold/i.test(text)) pushEvent(events, 'Complained about mould / disrepair', 'mould')
  if (/evict/i.test(text)) pushEvent(events, 'Eviction issue raised', 'evict', year)
  if (/landlord/i.test(text) && !parties.some((p) => p.role === 'landlord'))
    parties.push({ label: 'Landlord', role: 'landlord' })
  if (/tenant/i.test(text) && !parties.some((p) => p.role === 'tenant'))
    parties.push({ label: 'Client (tenant)', role: 'tenant' })

  // Employment
  if (/fired|dismiss|sacked/i.test(text)) pushEvent(events, 'Dismissal / job loss', 'dismissed', year)

  // Soft flags — never findings
  if (/bad character|criminal record|conviction/i.test(text)) {
    if (!softFlags.includes('character_concern_raised')) softFlags.push('character_concern_raised')
    pushEvent(events, 'Client raised character / suitability concern', 'bad character')
  }

  // Generic event if nothing specific but looks like a story beat
  if (events.length === prev.events.length && text.length > 24 && mode !== 'browse') {
    const short = text.length > 72 ? `${text.slice(0, 69)}…` : text
    pushEvent(events, short, text.slice(0, 40), year || relative)
  }

  // Goal extraction
  let goal = prev.goal
  const goalMatch = text.match(
    /(?:i (?:just )?want(?: to)?|i need(?: to)?|looking (?:for|to)|hoping to)\s+(.+)/i,
  )
  if (goalMatch) {
    goal = goalMatch[1].replace(/[.?!].*$/, '').trim()
  } else if (mode === 'browse' && /conveyanc|solicitor|lawyer/i.test(text) && !goal) {
    goal = matterType === 'conveyancing' ? 'Find a conveyancer' : 'Find suitable legal help'
  } else if (/need a (?:pi |personal injury )?lawyer|need a solicitor/i.test(text) && !goal) {
    goal = 'Speak to a suitable solicitor'
  }

  // Documents
  if (/refusal letter|decision letter/i.test(text) && !documents.includes('Refusal letter'))
    documents.push('Refusal letter')
  if (/tenancy/i.test(text) && !documents.includes('Tenancy agreement')) documents.push('Tenancy agreement')
  if (/contract|payslip/i.test(text) && !documents.includes('Employment documents'))
    documents.push('Employment documents')

  const safetyRisk =
    prev.safetyRisk || /immediate danger|homeless tonight|threaten to (?:kill|hurt)|domestic abuse/i.test(lower)

  // Narrative / cause hints from free text (do not overwrite richer answers)
  let whatHappened = prev.whatHappened
  let howCaused = prev.howCaused
  const looksLikeStory =
    text.length >= 40 &&
    /(happened|when i|i was|i slipped|i fell|i complained|they|because|after)/i.test(text)
  if (!whatHappened && looksLikeStory && !/i want|i need a|find a conveyanc/i.test(text)) {
    whatHappened = text
  }
  const causeMatch = text.match(
    /(?:caused by|because|due to|fault of|they (?:didn’t|did not|failed)|unsafe|negligen)\s*.+/i,
  )
  if (!howCaused && causeMatch) {
    howCaused = causeMatch[0].trim()
  }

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
