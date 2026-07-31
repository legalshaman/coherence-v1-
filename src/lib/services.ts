import type { MatterType, ServiceCard, SessionState } from '../types'
import type { KnowledgeHit } from './knowledgeTypes'

export type { KnowledgeHit }

type Catalogue = {
  collection: string
  articleCount: number
  sourceRoot: string
  articles: {
    id: string
    title: string
    topic: string
    description: string
    sourceUrl: string
    keywords: string[]
  }[]
}

let catalogueCache: Catalogue | null = null

async function loadCatalogue(): Promise<Catalogue> {
  if (catalogueCache) return catalogueCache
  const mod = await import('../data/immigrationKnowledge.json')
  catalogueCache = mod.default as Catalogue
  return catalogueCache
}

const FALLBACK: ServiceCard[] = [
  {
    id: 'find-adviser',
    title: 'Find an immigration adviser',
    type: 'solicitor / adviser',
    blurb: 'GOV.UK directory of regulated immigration advisers.',
    matterTypes: ['immigration'],
  },
  {
    id: 'cab',
    title: 'Citizens Advice',
    type: 'info / clinic',
    blurb: 'Free guidance and local referral pathways.',
    matterTypes: ['immigration', 'housing', 'employment', 'family', 'other', 'unknown'],
  },
  {
    id: 'sra-find',
    title: 'Find a solicitor (SRA / Law Society)',
    type: 'directory',
    blurb: 'Official directories for regulated solicitors.',
    matterTypes: ['other', 'family', 'unknown', 'personal_injury', 'immigration', 'housing', 'employment'],
  },
]

function sessionText(session: SessionState): string {
  return [
    ...session.rawInputs,
    session.whatHappened,
    session.howCaused,
    session.goal,
    ...session.events.map((e) => e.label),
    ...session.documents,
    session.matterType,
  ]
    .join(' ')
    .toLowerCase()
}

export function isImmigrationSession(session: SessionState): boolean {
  return (
    session.matterType === 'immigration' ||
    /\bilr\b|visa|home office|deport|asylum/i.test(session.rawInputs.join(' '))
  )
}

/** Score GOV.UK immigration articles against the intake session (Phase 1 trial). */
export async function matchImmigrationKnowledge(
  session: SessionState,
  limit = 6,
): Promise<KnowledgeHit[]> {
  const catalogue = await loadCatalogue()
  const text = sessionText(session)
  const scored = catalogue.articles.map((a) => {
    let score = 0
    for (const kw of a.keywords) {
      if (kw.length < 3) continue
      if (text.includes(kw)) score += kw.length > 5 ? 2 : 1
    }
    if (/refus|reject|appeal|review/.test(text) && /appeal|refus|review|reconsider/.test(a.id + a.title.toLowerCase()))
      score += 4
    if (/\bilr\b|indefinite leave|settlement|permanent/.test(text) && /indefinite|settlement|permanent|ilr/.test(a.id + a.title.toLowerCase()))
      score += 5
    if (/deport|remov|detain/.test(text) && /remov|detain|bail|return-home/.test(a.id)) score += 4
    if (/asylum|refugee|protect/.test(text) && /asylum|refugee|protect/.test(a.id + a.topic.toLowerCase()))
      score += 4
    if (/family|spouse|partner|child/.test(text) && /family|partner|child|spouse/.test(a.id + a.topic.toLowerCase()))
      score += 3
    if (/character|criminal|suitability/.test(text) && /appeal|adviser|refus/.test(a.id)) score += 2
    return {
      id: a.id,
      title: a.title,
      topic: a.topic,
      description: a.description,
      sourceUrl: a.sourceUrl,
      score,
    }
  })

  return scored
    .filter((h) => h.score > 0 && h.sourceUrl)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

export function matchServices(session: SessionState): ServiceCard[] {
  if (isImmigrationSession(session)) {
    const adviser = FALLBACK.find((f) => f.id === 'find-adviser')
    return adviser
      ? [
          {
            ...adviser,
            id: 'find-an-immigration-adviser',
            blurb: 'Search regulated advisers on GOV.UK. Full GOV.UK matches load on this screen.',
          },
        ]
      : FALLBACK.filter((f) => f.matterTypes.includes('immigration'))
  }

  const matter: MatterType = session.matterType
  const matched = FALLBACK.filter(
    (s) => s.matterTypes.includes(matter) || (matter === 'unknown' && s.id === 'sra-find'),
  )
  if (matched.length === 0) return FALLBACK.filter((s) => s.id === 'cab' || s.id === 'sra-find')
  return matched
}

export async function serviceUrl(id: string): Promise<string | undefined> {
  if (id === 'find-an-immigration-adviser' || id === 'find-adviser') {
    return 'https://www.gov.uk/find-an-immigration-adviser'
  }
  const catalogue = await loadCatalogue()
  return catalogue.articles.find((a) => a.id === id)?.sourceUrl
}

export function matterLabel(m: MatterType): string {
  const map: Record<MatterType, string> = {
    immigration: 'Immigration',
    personal_injury: 'Personal injury',
    housing: 'Housing',
    conveyancing: 'Conveyancing',
    employment: 'Employment',
    family: 'Family',
    other: 'General legal help',
    unknown: 'To be confirmed',
  }
  return map[m]
}

export async function trialDomainInfo() {
  const catalogue = await loadCatalogue()
  return {
    name: catalogue.collection,
    articleCount: catalogue.articleCount,
    sourceRoot: catalogue.sourceRoot,
  }
}
