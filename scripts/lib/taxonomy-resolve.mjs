/**
 * Taxonomy resolver + TaxonomyAgent.
 * Scores the live dispute (question) above scene-setting, applies excludes/conflicts,
 * optionally asks the LLM to break a close call.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chatJson, openRouterConfig } from './openrouter.mjs'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const POLICY = JSON.parse(fs.readFileSync(path.join(__dir, 'taxonomy-policy.json'), 'utf8'))

const DETECTORS = {
  pcn: (q) =>
    /\bpcns?\b/i.test(q) ||
    /\bpenalty charge( notices?)?\b/i.test(q) ||
    (/\b(parking ticket|parking fine)\b/i.test(q) &&
      /\b(council|appeal|permit|tribunal)\b/i.test(q)),
  vehicle_repair: (q) =>
    /\b(works?\s+van|company van)\b/i.test(q) ||
    /\b(garage|mechanic|main dealer)\b/i.test(q) ||
    (/\b(van|car|vehicle)\b/i.test(q) &&
      /\b(repair|repaired|garage|expansion tank|faulty|workmanship)\b/i.test(q)),
  shared_housing: (q) =>
    /\b(flatmate|housemate|lodger|joint tenancy|share[d]?\s+accommodation)\b/i.test(q),
  housing_repair: (q) =>
    /\b(disrepair|damp|mould|mold|housing association|landlord.{0,24}repair)\b/i.test(q) &&
    !/\b(works?\s+van|garage|mechanic)\b/i.test(q),
  neighbour_access: (q) =>
    /\b(neighbour|neighbor).{0,40}(driveway|car\s*port|carport|blocking|access|right of way)\b/i.test(
      q,
    ) || /\b(car\s*port|carport|easement|right of way)\b/i.test(q),
  motoring_ban: (q) =>
    /\b(driving ban|disqualif|banned from driving|in charge of (?:a |the )?vehicle)\b/i.test(q),
  property_purchase: (q) =>
    /\bestate agent\b/i.test(q) &&
    /\b(flat|house|property|building|demolition|cladding|surveyor|conveyanc|misrepresent|cash only)\b/i.test(
      q,
    ),
}

const ISSUE_PATTERNS = [
  {
    slug: 'parking_pcn',
    re: /\b(pcns?|penalty charge|parking ticket|parking fine|london tribunal|permit (road|zone)|restricted (road|hours)|hounslow)\b/i,
    weight: 28,
  },
  {
    slug: 'consumer_vehicle_repair',
    re: /\b(garage|mechanic|works?\s+van|car repair|expansion tank|poor workmanship|faulty (car|van|vehicle))\b/i,
    weight: 26,
  },
  {
    slug: 'conveyancing',
    re: /\b(estate agent|listed a flat|buying a flat|property purchase|surveyor|conveyanc|demolition|cladding|service charge|management fee|cash only|misrepresent)\b/i,
    weight: 30,
  },
  {
    slug: 'consumer',
    re: /\b(refund|faulty goods|trader|consumer rights|poor service)\b/i,
    weight: 16,
  },
  {
    slug: 'employment',
    re: /\b(unfair dismiss|employer|sacked|fired|redundan|acas|grievance|unpaid wages|employment tribunal|holiday pay)\b/i,
    weight: 24,
  },
  {
    slug: 'housing',
    re: /\b(landlord|tenancy|section 21|evict|deposit|flatmate|housemate|housing association|disrepair|damp|mould)\b/i,
    weight: 22,
  },
  {
    slug: 'neighbour_dispute',
    re: /\b(neighbour|neighbor|driveway|car\s*port|carport|right of way|easement|boundary|party wall)\b/i,
    weight: 22,
  },
  {
    slug: 'criminal_defence',
    re: /\b(driving ban|disqualif|arrest|caution|charged with|police interview)\b/i,
    weight: 24,
  },
  {
    slug: 'family',
    re: /\b(divorce|child arrangements|custody|domestic abuse|non-?molestation)\b/i,
    weight: 22,
  },
  {
    slug: 'immigration',
    re: /\b(visa|home office|indefinite leave|asylum|leave to remain)\b/i,
    weight: 22,
  },
]

function compiledExcludes() {
  const out = {}
  for (const [slug, list] of Object.entries(POLICY.excludes || {})) {
    out[slug] = (list || []).map((s) => new RegExp(s, 'i'))
  }
  return out
}

const EXCLUDES = compiledExcludes()

export function splitQuestionAndBackdrop(story, clientQuestion = '') {
  const text = String(story || '').trim()
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean)
  const qSentences = sentences.filter(
    (s) =>
      /[?]/.test(s) ||
      /^(are there|can |what |how |is there|grounds|should |do i|does he)\b/i.test(s.trim()),
  )
  const question = [clientQuestion, ...qSentences].filter(Boolean).join(' ').trim()
  const backdrop = sentences.filter((s) => !qSentences.includes(s)).join(' ').trim()
  return { question: question || '', backdrop: backdrop || text, full: text }
}

function employmentIsBackdropOnly(full) {
  const dispute = (POLICY.employmentDisputeCues || []).some((c) =>
    full.toLowerCase().includes(c.toLowerCase()),
  )
  const scene = (POLICY.backdropCues || []).some((c) => full.toLowerCase().includes(c.toLowerCase()))
  return scene && !dispute
}

function detectorHits(full) {
  const hits = {}
  for (const [name, fn] of Object.entries(DETECTORS)) {
    hits[name] = Boolean(fn(full))
  }
  return hits
}

function excluded(slug, full) {
  return (EXCLUDES[slug] || []).some((re) => re.test(full))
}

/**
 * Deterministic taxonomy score. Returns ranked candidates + mapped classify fields.
 */
export function resolveTaxonomyFromStory({
  latestText = '',
  clientQuestion = '',
  understanding = '',
} = {}) {
  const blob = [clientQuestion, understanding, latestText].filter(Boolean).join('\n')
  const { question, backdrop, full } = splitQuestionAndBackdrop(blob, clientQuestion)
  const detected = detectorHits(full)
  const scores = new Map()
  const sources = new Map()

  const add = (slug, pts, why) => {
    if (!slug || pts <= 0) return
    if (excluded(slug, full)) return
    scores.set(slug, (scores.get(slug) || 0) + pts)
    const list = sources.get(slug) || []
    list.push(why)
    sources.set(slug, list)
  }

  for (const row of ISSUE_PATTERNS) {
    if (row.re.test(question)) add(row.slug, row.weight * 2.4, 'question-pattern')
    else if (row.re.test(full)) add(row.slug, row.weight, 'story-pattern')
  }

  if (detected.pcn) add('parking_pcn', 40, 'detector:pcn')
  if (detected.vehicle_repair) add('consumer_vehicle_repair', 38, 'detector:vehicle_repair')
  if (
    !detected.pcn &&
    !detected.vehicle_repair &&
    /\b(unfair dismiss|employer|sacked|fired|acas|employment tribunal)\b/i.test(full)
  ) {
    add('employment', 22, 'employment-dispute')
  }
  if (detected.shared_housing) add('housing', 34, 'detector:shared_housing')
  if (detected.housing_repair) add('housing', 34, 'detector:housing_repair')
  if (detected.neighbour_access) add('neighbour_dispute', 36, 'detector:neighbour_access')
  if (detected.motoring_ban) add('criminal_defence', 40, 'detector:motoring_ban')
  if (detected.property_purchase) add('conveyancing', 44, 'detector:property_purchase')

  if (employmentIsBackdropOnly(full)) {
    scores.set('employment', (scores.get('employment') || 0) * 0.12)
    const list = sources.get('employment') || []
    list.push('backdrop-penalised')
    sources.set('employment', list)
  }

  for (const rule of POLICY.conflicts || []) {
    if (!detected[rule.when]) continue
    add(rule.prefer, 22, `conflict:${rule.when}`)
    for (const over of rule.over || []) {
      if (over === rule.prefer) continue
      if ((scores.get(over) || 0) > 0) {
        scores.set(over, scores.get(over) * 0.15)
        const list = sources.get(over) || []
        list.push(`lost-to:${rule.prefer}`)
        sources.set(over, list)
      }
    }
  }

  const candidates = [...scores.entries()]
    .map(([slug, score]) => ({
      slug,
      score: Math.round(score * 10) / 10,
      sources: sources.get(slug) || [],
    }))
    .filter((c) => c.score >= 4)
    .sort((a, b) => b.score - a.score)

  const top = candidates[0] || null
  const mapped = top ? POLICY.slugMap[top.slug] || { matterType: 'unknown', topicId: 'general' } : null
  const second = candidates[1]
  const close = Boolean(top && second && second.score / top.score >= 0.78)
  const confidence = !top ? 'low' : top.score >= 48 && !close ? 'high' : top.score >= 28 && !close ? 'medium' : 'low'

  return {
    agent: 'taxonomy',
    taxonomySlug: top?.slug || null,
    matterType: mapped?.matterType || 'unknown',
    topicId: mapped?.topicId || 'general',
    candidates,
    questionFocus: question.slice(0, 280),
    backdrop: backdrop.slice(0, 280),
    detected,
    confidence,
    closeCall: close,
    reason: top
      ? `${top.slug} (${(top.sources || []).slice(0, 3).join(', ')})`
      : 'no taxonomy match',
    searchBoostTerms: boostTermsFor(top?.slug, detected),
  }
}

function boostTermsFor(slug, detected) {
  if (slug === 'parking_pcn' || detected.pcn) {
    return [
      'appealing a parking ticket',
      'when to appeal a parking ticket',
      'penalty charge notice',
      'London Tribunals',
    ]
  }
  if (slug === 'consumer_vehicle_repair' || detected.vehicle_repair) {
    return [
      'problem with a car repair',
      'poor workmanship',
      'unhappy about poor service',
      'buying or repairing a car',
    ]
  }
  if (slug === 'housing' && detected.shared_housing) {
    return ['share accommodation', 'joint tenancy', 'lodger']
  }
  if (slug === 'neighbour_dispute') {
    return ['neighbour driveway', 'right of way', 'planning permission']
  }
  return []
}

const TAXONOMY_SYSTEM = `You are Legal Shaman's Taxonomy agent.
Pick the ONE legal issue that is the client's live dispute — not scene-setting.
If they say "someone at my work" but ask about PCNs, garage repairs, or a landlord, that is NOT employment.
Return JSON only: { "slug": "parking_pcn", "reason": "short" }
Allowed slugs: ${Object.keys(POLICY.slugMap).join(', ')}`

/**
 * TaxonomyAgent — deterministic resolve, LLM only on low-confidence / close call / critic retry.
 */
export async function runTaxonomyAgent({
  latestText,
  brief = {},
  critique = null,
} = {}) {
  let resolved = resolveTaxonomyFromStory({
    latestText,
    clientQuestion: brief.clientQuestion || '',
    understanding: brief.understanding || '',
  })

  const { apiKey } = openRouterConfig()
  const shouldAskLlm =
    Boolean(apiKey) &&
    (resolved.confidence === 'low' ||
      resolved.closeCall ||
      Boolean(critique) ||
      !resolved.taxonomySlug)

  if (shouldAskLlm) {
    const raw = await chatJson({
      system: TAXONOMY_SYSTEM,
      temperature: 0.1,
      purpose: critique ? 'legacy_taxonomy' : 'legacy_taxonomy',
      caller: 'taxonomy-resolve',
      retryReason: critique ? 'classify-critique' : undefined,
      user: [
        critique ? `Critic: ${critique}` : '',
        `Question: ${resolved.questionFocus || brief.clientQuestion || ''}`,
        `Candidates: ${JSON.stringify(resolved.candidates.slice(0, 5))}`,
        `Story:\n${String(latestText || '').slice(0, 1600)}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    })
    try {
      const parsed = raw ? JSON.parse(raw) : null
      const slug = String(parsed?.slug || '').trim()
      if (slug && POLICY.slugMap[slug]) {
        const mapped = POLICY.slugMap[slug]
        resolved = {
          ...resolved,
          taxonomySlug: slug,
          matterType: mapped.matterType,
          topicId: mapped.topicId,
          confidence: 'high',
          reason: `llm:${parsed.reason || slug}`,
          llmSlug: slug,
          searchBoostTerms: boostTermsFor(slug, resolved.detected),
        }
      }
    } catch {
      // keep deterministic
    }
  }

  return resolved
}
