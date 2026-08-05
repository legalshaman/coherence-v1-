/**
 * Narrative → timeline events (Node mirror of src/lib/timelineExtract.ts for eval scripts).
 */

const EVENT_PATTERNS = [
  { re: /\bilr\b.*appl(y|ied)|appl(y|ied).*\bilr\b/i, label: 'Applied for ILR' },
  { re: /\bilr\b.*(reject|refus)|(reject|refus).*\bilr\b/i, label: 'ILR application refused' },
  { re: /\bdeport/i, label: 'Deportation issue raised' },
  { re: /asylum.*(refus|reject)|(refus|reject).*asylum/i, label: 'Asylum claim refused' },
  { re: /accident at work|workplace accident|injured at work/i, label: 'Workplace accident' },
  { re: /\b(slipped|fell|injured)\b/i, label: 'Injury / accident' },
  { re: /lock(?:ed)?(?:\s+\w+){0,2}\s*out/i, label: 'Locked out of property' },
  { re: /mould|mold/i, label: 'Complained about mould / disrepair' },
  { re: /\bevict/i, label: 'Eviction issue raised' },
  { re: /section\s*21/i, label: 'Section 21 notice' },
  { re: /fired|dismiss|sacked/i, label: 'Dismissal / job loss' },
  { re: /unpaid wages|hasn'?t paid|wage.*not paid/i, label: 'Unpaid wages raised' },
  { re: /\bbought\b.*\b(car|vehicle)\b|\bpurchased\b.*\b(car|vehicle)\b/i, label: 'Purchased vehicle' },
  { re: /fault codes?|battery died|battery.*fault|broke down|not as described/i, label: 'Vehicle fault reported' },
  { re: /replaced.*battery|rectif|repaired|fixed.*car/i, label: 'Repair or replacement attempted' },
  { re: /refus.*fix|won'?t fix|rejected.*claim|refuse to fix|refuse to repair/i, label: 'Trader refused remedy' },
  { re: /complain|wrote (to|a letter)|sent a letter|template letter/i, label: 'Complaint raised' },
  { re: /warrant|guarantee/i, label: 'Warranty / guarantee raised' },
  { re: /bailiff|enforcement agent/i, label: 'Bailiff / enforcement contact' },
  { re: /ccj|county court judgment/i, label: 'CCJ / court judgment' },
  { re: /bad character|criminal record|conviction/i, label: 'Character / suitability concern raised' },
  { re: /domestic abuse|hit me|threaten/i, label: 'Domestic abuse / safety concern' },
  { re: /deposit.*not return|withheld.*deposit/i, label: 'Deposit dispute' },
  { re: /notice to quit|notice period/i, label: 'Notice given' },
]

const MONTH_DATE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{1,2}(?:st|nd|rd|th)?)?(?:,?\s*((?:19|20)\d{2}))?\b/i

function uid() {
  return Math.random().toString(36).slice(2, 10)
}

function extractDate(chunk) {
  const month = chunk.match(MONTH_DATE)?.[0]
  if (month) return month
  const year = chunk.match(/\b((?:19|20)\d{2})\b/)?.[0]
  if (year) return year
  return chunk.match(
    /\b(last week|yesterday|today|last month|this year|two weeks ago|few weeks ago|last year|recently|earlier this year)\b/i,
  )?.[0]
}

export function splitNarrativeBeats(text) {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []

  const multiSentence = /[.!?].+[.!?]/.test(normalized)
  if (normalized.length < 100 && !multiSentence) return [normalized]

  const parts = normalized
    .split(
      /(?<=[.!?])\s+(?=[A-Z"'(])|[;]\s+|\s+[,]?\s*and then\s+|\s+then\s+|\s+after that\s+|\s+later[,]?\s+|\s+subsequently\s+|\s+a few (?:days|weeks|months) later\s+|\s+two weeks later\s+|\s+the next day\s+|\s+next day\s+/i,
    )
    .map((s) => s.trim().replace(/^[,.\s]+|[,.\s]+$/g, ''))
    .filter((s) => s.length >= 16)

  if (parts.length >= 2) return parts
  return [normalized]
}

function labelBeat(beat) {
  for (const { re, label } of EVENT_PATTERNS) {
    if (re.test(beat)) return label
  }
  const trimmed = beat.replace(/^[,.\s]+|[,.\s]+$/g, '')
  if (trimmed.length <= 72) return trimmed
  const cut = trimmed.slice(0, 72)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 36 ? cut.slice(0, lastSpace) : cut) + '…'
}

function isDuplicate(existing, candidate) {
  const label = candidate.label.toLowerCase()
  const span = (candidate.rawSpan || '').slice(0, 36).toLowerCase()
  return existing.some((e) => {
    if (e.label.toLowerCase() === label) return true
    const exSpan = (e.rawSpan || e.label || '').slice(0, 36).toLowerCase()
    if (span && exSpan && span === exSpan) return true
    if (span.length > 20 && exSpan.includes(span.slice(0, 20))) return true
    if (exSpan.length > 20 && span.includes(exSpan.slice(0, 20))) return true
    return false
  })
}

export function extractNarrativeEvents(text) {
  const beats = splitNarrativeBeats(text)
  const results = []
  const seenLabels = new Set()

  for (const beat of beats) {
    const label = labelBeat(beat)
    const key = label.toLowerCase()
    if (seenLabels.has(key)) continue
    seenLabels.add(key)
    results.push({ label, rawSpan: beat, dateApprox: extractDate(beat) })
  }

  return results
}

export function mergeTimelineEvents(existing, extracted) {
  const out = [...existing]
  for (const e of extracted) {
    if (isDuplicate(out, e)) continue
    out.push({ id: uid(), kind: 'event', label: e.label, rawSpan: e.rawSpan, dateApprox: e.dateApprox })
  }
  return out
}

export function looksLikeMultiBeatNarrative(text) {
  const t = text.trim()
  if (t.length < 80) return false
  if (/[.!?].+[.!?]/.test(t)) return true
  if (/\b(then|after that|later|subsequently|next day|two weeks)\b/i.test(t)) return true
  return splitNarrativeBeats(t).length >= 2
}
