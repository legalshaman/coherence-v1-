/**
 * Policy-aware answer package (AGENTS.md schema) for Overview / Recommendation.
 * Areas/Reference + primary-law spine first; Directory never as primary law; free help before firms.
 */
import type { SessionState } from '../types'
import type { LegalFrame } from './frames'
import craSpine from '../data/primaryLaw/craGoodsRemedies.json'
import { checkAnswerCitations, type CitationIssue } from './citationCheck'

export type AnswerBullet = {
  text: string
  sourceTitle: string
  sourceUrl: string
  tier: 'areas' | 'reference' | 'primary-law' | 'trusted-guidance' | 'getting-help'
}

export type AnswerWikiLink = {
  title: string
  path: string
  tier: 'areas' | 'reference'
}

export type AnswerFirm = {
  name: string
  directoryUrl: string
  note: string
}

export type AnswerPackage = {
  /** AGENTS.md sections */
  answerOverview: string
  bullets: AnswerBullet[]
  wikiPages: AnswerWikiLink[]
  freeHelp: { title: string; url: string; blurb: string }[]
  recommendedFirms: AnswerFirm[]
  sources: { title: string; url: string; kind: string }[]
  citation: { ok: boolean; issues: CitationIssue[] }
  matchedTopicId: string | null
  policyNote: string
}

function blob(session: SessionState, frames: LegalFrame[]): string {
  return [
    ...session.rawInputs,
    session.whatHappened,
    session.howCaused,
    session.goal,
    session.matterType,
    ...session.events.map((e) => `${e.label} ${e.rawSpan ?? ''}`),
    ...frames.map((f) => f.id),
  ]
    .join(' ')
    .toLowerCase()
}

function isUsedCarReject(text: string, matter: string): boolean {
  const car = /\bcar\b|vehicle|dealer|garage|mot\b|fault codes?|used car|motor\b/.test(text)
  const remedy =
    /reject|refund|repair|faulty|fault codes?|not fixed|still broken|consumer|warranty|trader/.test(
      text,
    )
  return (matter === 'consumer' || car) && (car || remedy) && (car || matter === 'consumer')
}

function pickSections(text: string) {
  const sections = craSpine.sections
  const want30 = /30 day|short-?term|within a month|just bought|few days/.test(text)
  const wantDeduction = /deduct|deduction for use|use of the car|mileage deduction/.test(text)
  const wantRepair = /repair|fault codes?|not fixed|still|failed|came back/.test(text)

  const ids = new Set<string>(['s9', 's19'])
  if (want30) {
    ids.add('s20')
    ids.add('s22')
  }
  if (wantRepair || !want30) {
    ids.add('s23')
    ids.add('s24')
  }
  if (wantDeduction) ids.add('s24')
  // Always include s.24 for car reject after repair stories
  if (wantRepair) ids.add('s24')

  return sections.filter((s) => ids.has(s.id))
}

/**
 * Build AGENTS-shaped overview/recommendation for the session.
 * Firms are empty unless a 5+ firm-topic index is wired; free help always first.
 */
export function buildAnswerPackage(
  session: SessionState,
  frames: LegalFrame[] = [],
): AnswerPackage {
  const text = blob(session, frames)
  const carCase = isUsedCarReject(text, session.matterType)

  if (!carCase) {
    const empty: AnswerPackage = {
      answerOverview:
        'No curated primary-law remedy package matched yet for this story. Use free help and the matched wiki pathway, then verify any statute on legislation.gov.uk.',
      bullets: [],
      wikiPages: [],
      freeHelp: [
        {
          title: 'Citizens Advice',
          url: 'https://www.citizensadvice.org.uk/get-advice/',
          blurb: 'Free guidance and local referral pathways.',
        },
      ],
      recommendedFirms: [],
      sources: [],
      citation: { ok: true, issues: [] },
      matchedTopicId: null,
      policyNote:
        'Policy: Areas → Reference → primary law → Getting Help → Directory last. Firms only after free help and 5+ topic index.',
    }
    return empty
  }

  const sections = pickSections(text)
  const bullets: AnswerBullet[] = [
    {
      text: 'For a used car bought from a trader, the Consumer Rights Act 2015 usually requires goods to be of satisfactory quality, fit for purpose, and as described.',
      sourceTitle: 'CRA s.9 / s.10 / s.11',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/9',
      tier: 'primary-law',
    },
    {
      text: 'Within about 30 days of delivery you may have a short-term right to reject for non-conformity; asking for a repair can pause that clock while you wait.',
      sourceTitle: 'CRA s.22',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/22',
      tier: 'primary-law',
    },
    {
      text: 'After the short-term window, repair or replacement is often the first statutory route — within a reasonable time and without significant inconvenience.',
      sourceTitle: 'CRA s.23',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/23',
      tier: 'primary-law',
    },
    {
      text: 'If one repair or replacement fails (faults remain) or repair is not done properly in time, you may choose a price reduction or the final right to reject — not both (CRA s.24(5)–(7)).',
      sourceTitle: 'CRA s.24(5)–(7)',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/24',
      tier: 'primary-law',
    },
    {
      text: 'On final reject of a motor vehicle, a refund may be reduced for use — the usual first-6-months bar on use deduction does not apply to motor vehicles (CRA s.24(10)).',
      sourceTitle: 'CRA s.24(10)',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/24',
      tier: 'primary-law',
    },
    {
      text: 'If a fault appears within 6 months of delivery, the Act generally treats it as present at delivery unless the trader proves otherwise (see CRA s.19).',
      sourceTitle: 'CRA s.19',
      sourceUrl: 'https://www.legislation.gov.uk/ukpga/2015/15/section/19',
      tier: 'primary-law',
    },
    {
      text: 'A warranty or Motor Ombudsman membership sits alongside CRA rights — it does not replace them. Citizens Advice frames trader vs private seller and practical steps.',
      sourceTitle: 'Citizens Advice — Buying a used car',
      sourceUrl: 'https://www.citizensadvice.org.uk/consumer/buying-or-repairing-a-car/buying-a-used-car/',
      tier: 'trusted-guidance',
    },
  ]

  // Filter bullets to those backed by selected sections + always keep guidance + s24 if repair
  const sectionUrls = new Set(sections.map((s) => s.url))
  const filtered = bullets.filter((b) => {
    if (b.tier === 'trusted-guidance') return true
    if (b.sourceUrl.includes('/section/24') && /repair|fault|reject|deduct/.test(text)) return true
    return sectionUrls.has(b.sourceUrl) || b.sourceUrl.includes('/section/9')
  })

  const wikiPages: AnswerWikiLink[] = [
    {
      title: craSpine.remedyPage.title,
      path: craSpine.remedyPage.wikiPath,
      tier: 'areas',
    },
    {
      title: 'Consumer Rights Act 2015 — repair and reject',
      path: craSpine.remedyPage.referencePath,
      tier: 'reference',
    },
  ]

  const freeHelp = [
    {
      title: 'Citizens Advice — used car problems',
      url: 'https://www.citizensadvice.org.uk/consumer/buying-or-repairing-a-car/buying-a-used-car/',
      blurb: 'Free rights framing and next steps (trader vs private seller).',
    },
    {
      title: 'Citizens Advice decision tree',
      url: 'https://www.citizensadvice.org.uk/consumer/buying-or-repairing-a-car/buying-a-used-car/problem-with-a-used-car/',
      blurb: 'Interactive tool for used-car problems.',
    },
  ]

  const sources = [
    ...sections.map((s) => ({
      title: s.label,
      url: s.url,
      kind: 'primary-law',
    })),
    ...craSpine.trustedGuidance.map((g) => ({
      title: g.title,
      url: g.url,
      kind: 'trusted-guidance',
    })),
  ]

  const pack: AnswerPackage = {
    answerOverview:
      'For a faulty used car bought from a trader, start with the Consumer Rights Act 2015 remedies ladder (short-term reject → repair/replacement → final reject or price reduction), then use Citizens Advice / Motor Ombudsman for process — not firm blogs as primary law. This is information and signposting, not advice on your specific outcome.',
    bullets: filtered,
    wikiPages,
    freeHelp,
    recommendedFirms: [], // 5+ firm-topic gate — empty until index qualifies
    sources,
    citation: { ok: true, issues: [] },
    matchedTopicId: 'car-reject-failed-repair',
    policyNote:
      'Free help first. Firms only from firm-topic-recommendations.json (5+ articles, SRA filter). Directory is never primary law.',
  }

  pack.citation = checkAnswerCitations(pack)
  return pack
}
