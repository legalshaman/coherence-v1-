/**
 * Guard against Visas/citizenship GOV.UK pages winning as “primary” cites
 * on non-immigration domain wikis (citizenship scrape dominates govuk catalogue).
 *
 * Also demotes wiki-guides: never sole primary cite; firm-only Sources
 * (Lawhive / Taylor Rose) rank like tertiary. Firm topic hubs (Employment Law,
 * Family Law, …) only seed the domain they belong to.
 */

/** URL / title / topic signals that belong to immigration–citizenship, not civil C1. */
export const IMM_CITIZENSHIP_NOISE =
  /immigration|visa|asylum|refugee|indefinite.?leave|settled.?status|appendix-?fm|citizenship|british-citizen|british.?national|leave-to-remain|home-office|suitability-section|deprivation-of-british|entry-clearance|permission-to-stay|curtailment|cancellation-of-permission|\bilr\b|ukraine|eu.?settlement|settlement.?scheme|nationality|naturalisation|passport.?office|border.?force|deport|removal|immigration-status/i

const DEFAULT_EXCLUDE_TOPICS = [/^\s*immigration\s*$/i, /^\s*citizenship\s*$/i, /^\s*asylum\s*$/i, /^\s*visas?\s*$/i]

/** Firm commentary — wiki-guides whose live URL is only this count as tertiary-like. */
export const FIRM_SOURCE_URL = /lawhive\.co\.uk|taylorrose/i

/** Official / secondary advice hosts suitable as a real primary cite. */
export const OFFICIAL_ADVICE_URL =
  /citizensadvice\.org\.uk|advicenow\.org\.uk|(?:^|\/\/)(?:www\.)?gov\.uk|legislation\.gov\.uk|justice\.gov\.uk|shelter\.org\.uk|sheltercymru\.org\.uk|acas\.org\.uk|moneyhelper\.org\.uk|equalityhumanrights\.com/i

/**
 * Broad Lawhive / Taylor Rose category hubs → owning domain.
 * Keyword false positives (e.g. parental ⊂ rent) must not plant these on other domains.
 */
export const FIRM_TOPIC_HUB_DOMAIN = {
  'employment law': 'employment',
  employment: 'employment',
  'family law': 'family',
  family: 'family',
  'immigration law': 'immigration',
  immigration: 'immigration',
  'housing law': 'housing',
  housing: 'housing',
  'commercial property': 'housing',
  'landlord & tenant': 'housing',
  'landlord and tenant': 'housing',
  property: 'housing',
  // Litigation / recovery sits with debt (not housing keyword bleed)
  'commercial litigation': 'debt',
  'criminal law': 'crime',
  crime: 'crime',
  'consumer law': 'consumer',
  consumer: 'consumer',
  'debt recovery': 'debt',
  debt: 'debt',
}

/**
 * Generic catalogue topic slugs that must not form domain topic pages
 * unless the domain owns them (kills housing topics named law/part/pd/posts/…).
 */
export const GENERIC_TOPIC_OWNER = {
  law: null, // never a domain topic page
  part: null,
  pd: null,
  posts: null,
  consumer: 'consumer',
  debt: 'debt',
  family: 'family',
  work: 'employment',
  employment: 'employment',
  housing: 'housing',
  immigration: 'immigration',
  citizenship: 'immigration',
  benefits: 'debt',
  money: 'debt',
  credit: 'debt',
}

export function isFirmCollection(a) {
  const cid = String(a?.collectionId || '')
  if (cid === 'lawhive' || cid === 'taylor-rose') return true
  return /^(lawhive|taylor-rose)__/.test(String(a?.id || ''))
}

/** True when a compiled topic title is allowed on this domain. */
export function topicBelongsToDomain(topic, domainId) {
  const t = String(topic || '')
    .toLowerCase()
    .trim()
  if (!t) return false
  if (Object.prototype.hasOwnProperty.call(GENERIC_TOPIC_OWNER, t)) {
    const owner = GENERIC_TOPIC_OWNER[t]
    return owner != null && owner === domainId
  }
  if (Object.prototype.hasOwnProperty.call(FIRM_TOPIC_HUB_DOMAIN, t)) {
    return FIRM_TOPIC_HUB_DOMAIN[t] === domainId
  }
  return true
}

export function articleNoiseBlob(a) {
  return [
    a?.sourceUrl,
    a?.url,
    a?.title,
    a?.topic,
    a?.id,
    a?.slug,
    a?.shortId,
    a?.path,
    (a?.keywords || []).join(' '),
  ]
    .filter(Boolean)
    .join(' ')
}

/** True when this article/URL must not be a primary cite outside immigration. */
export function isOffDomainOfficialNoise(a, domainId) {
  if (!a || domainId === 'immigration') return false
  const topic = String(a.topic || '')
  if (/^(citizenship|highway-code)$/i.test(topic)) return true
  return IMM_CITIZENSHIP_NOISE.test(articleNoiseBlob(a))
}

export function mergedExcludeTopics(domain) {
  if (domain.id === 'immigration') return domain.excludeTopics || []
  return [...(domain.excludeTopics || []), ...DEFAULT_EXCLUDE_TOPICS]
}

export function isWikiGuideArticle(a) {
  if (!a) return false
  if (a.collectionId === 'wiki-guides') return true
  return String(a.id || '').startsWith('wiki-guides__')
}

/**
 * Wiki-guide whose sourceUrl is missing or firm-only (no CAB / AdviceNow / GOV.UK).
 * These should rank like tertiary and never be primary.
 */
export function isFirmOnlyWikiGuide(a) {
  if (!isWikiGuideArticle(a)) return false
  const url = String(a.sourceUrl || a.url || '').trim()
  if (!url) return true
  if (OFFICIAL_ADVICE_URL.test(url)) return false
  return true
}

/**
 * Firm catalogue article under a named topic hub (Employment Law, Family Law, …).
 * Returns owning domain id, or null if not a known hub.
 */
export function firmTopicHubDomain(a) {
  if (!isFirmCollection(a)) return null
  const topic = String(a.topic || '')
    .toLowerCase()
    .trim()
  if (!topic) return null
  if (Object.prototype.hasOwnProperty.call(FIRM_TOPIC_HUB_DOMAIN, topic)) {
    return FIRM_TOPIC_HUB_DOMAIN[topic]
  }
  // Title-only hubs (rare): exact hub name as article title
  const title = String(a.title || '')
    .toLowerCase()
    .trim()
  if (Object.prototype.hasOwnProperty.call(FIRM_TOPIC_HUB_DOMAIN, title)) {
    return FIRM_TOPIC_HUB_DOMAIN[title]
  }
  return null
}

/** Drop Lawhive/Taylor Rose hub articles from domains they do not own. */
export function firmHubBelongsToDomain(a, domainId) {
  const hubDomain = firmTopicHubDomain(a)
  if (!hubDomain) return true
  return hubDomain === domainId
}

/** Gap-tier B commentary wiki-guides (or unmarked firm-only). */
export function isGapTierCommentary(a) {
  const tier = String(a?.gap_tier || a?.gapTier || '').toUpperCase()
  if (tier === 'B') return true
  if (tier === 'C') return true
  if (a?.guidanceRole === 'commentary' || a?.guidance_role === 'commentary') return true
  return false
}

/**
 * Exclude from pathway sourceIds: firm-only wiki-guides, gap B/C, unresolvable.
 */
export function excludeFromPathwaySources(a) {
  if (!a) return true
  if (a.unresolvable) return true
  if (isFirmOnlyWikiGuide(a)) return true
  if (isGapTierCommentary(a)) return true
  return false
}

/**
 * Authority used for ranking / primary pick.
 * Firm-only wiki-guides → tertiary; other wiki-guides stay secondary but
 * {@link pickPrimaryCite} still refuses them as sole primary.
 */
export function effectiveCiteAuthority(a) {
  if (isFirmOnlyWikiGuide(a)) return 'tertiary'
  if (a?.authority === 'primary' || a?.authority === 'secondary' || a?.authority === 'tertiary') {
    return a.authority
  }
  return 'secondary'
}

/**
 * Prefer secondary CAB/AdviceNow over tertiary firm blogs when picking a cite.
 * Prefer real primary → secondary → non-tertiary; never prefer immigration noise on other domains.
 *
 * Wiki-guides are never the primary cite when any non-wiki-guide URL exists.
 * Firm-only wiki-guides are never primary. Official-backed wiki-guides are only
 * used as a last-resort primary when nothing else is available (topics/entities).
 */
export function pickPrimaryCite(candidates, domainId, opts = {}) {
  const allowWikiGuideFallback = opts.allowWikiGuideFallback === true
  const list = (candidates || []).filter(Boolean)
  const clean = list.filter((a) => a.sourceUrl && !isOffDomainOfficialNoise(a, domainId))
  const pool = clean.length
    ? clean
    : list.filter((a) => a.sourceUrl && effectiveCiteAuthority(a) === 'secondary')

  const nonWiki = pool.filter((a) => !isWikiGuideArticle(a))
  const pickFrom = (rows) =>
    rows.find((a) => effectiveCiteAuthority(a) === 'primary') ||
    rows.find((a) => effectiveCiteAuthority(a) === 'secondary') ||
    rows.find((a) => effectiveCiteAuthority(a) !== 'tertiary') ||
    rows[0] ||
    null

  if (nonWiki.length) {
    return pickFrom(nonWiki)
  }

  // Only wiki-guides (or empty). Never firm-only as primary.
  if (!allowWikiGuideFallback) return null
  const officialWiki = pool.filter((a) => isWikiGuideArticle(a) && !isFirmOnlyWikiGuide(a))
  return officialWiki[0] || null
}
