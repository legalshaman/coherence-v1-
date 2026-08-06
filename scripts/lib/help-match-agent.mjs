/**
 * HelpMatchAgent — free help first, then solicitor / directory pointers.
 * Live SRA register (Postgres) feeds solicitor matches after free help.
 * Never treats Directory firm blogs as primary law or as the first recommendation.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { searchSraOrganisations, sraDbStatus } from './sra-live-search.mjs'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const DATA = path.join(__dir, '../../src/data')
const LEGAL_SHAMAN =
  process.env.LEGAL_SHAMAN_ROOT || '/home/pravda/Projects/legal_shaman'

function loadJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const TOPIC_FREE_HELP = {
  'housing-access': [
    {
      id: 'cab-housing',
      title: 'Citizens Advice — housing',
      type: 'free-help',
      blurb: 'Free housing guidance and local referral pathways.',
      url: 'https://www.citizensadvice.org.uk/housing/',
      tier: 'free',
    },
    {
      id: 'planning-portal',
      title: 'Find a planning decision (GOV.UK)',
      type: 'free-help',
      blurb: 'Search local planning applications and decisions for the car port / works.',
      url: 'https://www.gov.uk/search-register-planning-decisions',
      tier: 'free',
    },
    {
      id: 'advicenow',
      title: 'Advicenow',
      type: 'free-help',
      blurb: 'Step-by-step guides for people dealing with legal problems.',
      url: 'https://www.advicenow.org.uk/',
      tier: 'free',
    },
  ],
  'consumer-car': [
    {
      id: 'cab-used-car',
      title: 'Citizens Advice — used car problems',
      type: 'free-help',
      blurb: 'Free rights framing for trader vs private seller and next steps.',
      url: 'https://www.citizensadvice.org.uk/consumer/buying-or-repairing-a-car/buying-a-used-car/',
      tier: 'free',
    },
    {
      id: 'motor-ombudsman',
      title: 'The Motor Ombudsman',
      type: 'free-help',
      blurb: 'ADR / guidance for motor industry disputes (where the dealer is in a scheme).',
      url: 'https://www.themotorombudsman.org/',
      tier: 'free',
    },
  ],
  'crime-motoring': [
    {
      id: 'cab-general',
      title: 'Citizens Advice',
      type: 'free-help',
      blurb: 'Free guidance and local referral pathways.',
      url: 'https://www.citizensadvice.org.uk/get-advice/',
      tier: 'free',
    },
  ],
  general: [
    {
      id: 'cab-general',
      title: 'Citizens Advice',
      type: 'free-help',
      blurb: 'Free guidance and local referral pathways.',
      url: 'https://www.citizensadvice.org.uk/get-advice/',
      tier: 'free',
    },
  ],
}

const MATTER_PRACTICE = {
  housing: 'Property Law',
  consumer: 'Consumer Law',
  crime: 'Crime',
  employment: 'Employment Law',
  family: 'Family Law',
  immigration: 'Immigration',
  debt: 'Debt',
  personal_injury: 'Personal Injury',
}

function matchSignposts(matterType, topicId, latestText) {
  const bundle = loadJson(path.join(DATA, 'v1Signposting.json'))
  if (!bundle?.sections) return []
  const text = String(latestText || '').toLowerCase()
  const hits = []

  for (const section of bundle.sections) {
    const matterBoost = (section.matterTypes || []).includes(matterType)
    for (const r of section.resources || []) {
      const hay = `${r.name} ${r.description || ''}`.toLowerCase()
      let score = matterBoost ? 4 : 0
      if (topicId === 'housing-access' && /housing|shelter|homeless|tenant/.test(hay)) score += 8
      if (topicId === 'consumer-car' && /consumer|car|resolver|which/.test(hay)) score += 8
      if (topicId === 'crime-motoring' && /crime|criminal|motoring|police/.test(hay)) score += 6
      if (/citizens advice|advicenow|lawworks|pro bono|legal aid/.test(hay)) score += 5
      if (/therap|counsell|intercultural|wellbeing/.test(hay) && !/trauma|mental/.test(text))
        score -= 15
      if (score < 5) continue
      hits.push({
        id: `signpost:${section.title}:${r.name}`.toLowerCase().replace(/\s+/g, '-').slice(0, 80),
        title: r.name,
        type: 'signpost',
        blurb: (r.description || '').slice(0, 180),
        url: r.url || r.links?.[0]?.url,
        phone: r.phone,
        section: section.title,
        score,
        tier: 'free',
      })
    }
  }

  hits.sort((a, b) => b.score - a.score)
  return hits.slice(0, 6)
}

function directoryPointers(matterType, locationHint) {
  const bundle = loadJson(path.join(DATA, 'v1Directories.json'))
  const entries = bundle?.entries || []
  const out = []
  for (const e of entries) {
    if (e.matterTypes && !e.matterTypes.includes(matterType) && !e.matterTypes.includes('other')) {
      // still allow universal directories
      if (!/sra|law society|citizens advice|legal aid|find a solicitor/i.test(e.title)) continue
    }
    let url = e.url
    if (e.searchUrlTemplate) {
      const q = encodeURIComponent(
        locationHint
          ? `${matterType === 'housing' ? 'housing' : matterType} ${locationHint}`
          : matterType === 'consumer'
            ? 'consumer rights'
            : matterType === 'housing'
              ? 'housing neighbour dispute'
              : matterType === 'crime'
                ? 'motoring'
                : 'solicitor',
      )
      url = e.searchUrlTemplate.replace('{query}', q).replace('{issue}', q)
    }
    out.push({
      id: `dir:${e.id}`,
      title: e.title,
      type: 'directory',
      blurb: e.blurb,
      url,
      tier: 'directory',
      score: /sra|law society/i.test(e.title) ? 10 : 6,
    })
  }
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, 4)
}

function firmTopicInfluencers(matterType, topicId) {
  const recPath = path.join(LEGAL_SHAMAN, 'data/firm-topic-recommendations.json')
  const data = loadJson(recPath)
  if (!data?.practice_areas) return []
  const key = MATTER_PRACTICE[matterType] || (topicId === 'consumer-car' ? 'Consumer Law' : null)
  if (!key) return []
  const rows = data.practice_areas[key] || []
  return rows
    .filter((r) => (r.article_count || 0) >= 5)
    .slice(0, 3)
    .map((r) => ({
      id: `firm-topic:${r.firm}`,
      title: r.firm,
      type: 'influencer-signpost',
      blurb: `${r.article_count} indexed articles on ${key} — signposting only, not an endorsement. Prefer free help first.`,
      url: r.directory_url || `https://legalshaman.com/search?q=${encodeURIComponent(r.firm)}`,
      sraId: r.sra_id || undefined,
      tier: 'solicitor',
      articleCount: r.article_count,
      score: r.article_count,
    }))
}

function liveSraSolicitors(hits, matterType, wantCar) {
  return (hits || []).map((h) => {
    const place = [h.city, h.postcode].filter(Boolean).join(' ')
    const areas = String(h.workArea || '')
      .replace(/[\[\]"]/g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3)
    const reason =
      wantCar || matterType === 'consumer'
        ? 'Listed for Consumer work on the SRA register — confirm they take this matter'
        : matterType === 'housing'
          ? 'Listed for property / housing work on the SRA register'
          : 'Matched from live SRA register — verify specialism on their profile'
    return {
      id: `sra-live:${h.sraId}`,
      title: h.name,
      type: 'sra-live',
      blurb: [reason, place, areas.length ? `Work areas: ${areas.join(', ')}` : '', h.sraId ? `SRA ${h.sraId}` : '']
        .filter(Boolean)
        .join(' · ')
        .slice(0, 220),
      url:
        h.profileUrl ||
        h.website ||
        `https://www.sra.org.uk/consumers/register/search/?searchText=${encodeURIComponent(h.sraId || h.name)}`,
      phone: h.phone || undefined,
      sraId: h.sraId,
      tier: 'solicitor',
      source: 'sra-live',
      score: h.score || 0,
    }
  })
}

/**
 * @param {{ topicId?: string, matterType?: string, latestText?: string, locationHint?: string, jurisdiction?: string, critique?: string }} opts
 */
export async function runHelpMatchAgent(opts = {}) {
  const topicId = opts.topicId || 'general'
  const matterType = opts.matterType || 'unknown'
  const latestText = opts.latestText || ''
  const locationHint = opts.locationHint || ''

  const curated = TOPIC_FREE_HELP[topicId] || TOPIC_FREE_HELP.general
  const signposts = matchSignposts(matterType, topicId, latestText)

  // Dedupe free help by title
  const freeHelp = []
  const seen = new Set()
  for (const row of [...curated, ...signposts]) {
    const key = (row.title || '').toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    freeHelp.push(row)
    if (freeHelp.length >= 8) break
  }

  const directories = directoryPointers(matterType, locationHint)

  const wantCar =
    topicId === 'consumer-car' ||
    /\bcar\b|vehicle|dealer|garage|mot\b|used car|motor\b/.test(String(latestText).toLowerCase())
  const wantConsumer = matterType === 'consumer' || topicId === 'consumer-car' || wantCar
  const wantHousing =
    matterType === 'housing' ||
    topicId === 'housing-access' ||
    /neighbour|driveway|landlord|tenant|boundary|planning/.test(String(latestText).toLowerCase())
  const wantEmployment = matterType === 'employment'
  const wantImmigration = matterType === 'immigration'

  const [sraStatus, sraSearch] = await Promise.all([
    sraDbStatus(),
    searchSraOrganisations({
      locationHint,
      matterType,
      query: latestText,
      limit: 5,
      wantCar,
      wantConsumer,
      wantHousing,
      wantEmployment,
      wantImmigration,
    }),
  ])

  const live = liveSraSolicitors(sraSearch.hits, matterType, wantCar)
  const influencers = firmTopicInfluencers(matterType, topicId).filter(
    (f) => !live.some((l) => l.sraId && f.sraId && l.sraId === f.sraId),
  )

  // Prefer live register; keep 5+ firm-topic signposts as secondary when live is thin
  let solicitors = [...live]
  if (solicitors.length < 3) {
    solicitors = [...solicitors, ...influencers].slice(0, 5)
  }

  // Policy: never emit solicitors if free help empty (should not happen)
  if (freeHelp.length === 0) {
    solicitors = []
  }

  // On critique about firms-before-free-help, strip solicitors
  if (opts.critique && /firms before free|free help first/i.test(opts.critique)) {
    solicitors = []
  }

  return {
    agent: 'helpMatch',
    policy: 'free-first',
    topicId,
    matterType,
    freeHelp,
    signposts: signposts.slice(0, 6),
    directories,
    solicitors,
    sra: {
      configured: sraStatus.configured,
      reachable: sraStatus.reachable,
      total: sraStatus.total,
      hitCount: live.length,
      error: sraSearch.error || sraStatus.error || null,
    },
    /** Ordered for UI: free → directories → solicitors (after free) */
    ranked: [
      ...freeHelp.map((h) => ({ ...h, group: 'freeHelp' })),
      ...directories.map((h) => ({ ...h, group: 'directories' })),
      ...solicitors.map((h) => ({ ...h, group: 'solicitors' })),
    ],
  }
}
