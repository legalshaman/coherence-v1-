/**
 * Shared Phase 2 wiki harness — mirrors src/lib/wiki.ts + frames heuristics
 * so Node scripts can eval without a TS loader.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '../..')

export function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

/** Mirror of proposeLegalFrames (frames.ts) across C1 domains. */
export function proposeFrameIds(text, mode = 'dispute') {
  const t = String(text).toLowerCase()
  const ids = []
  const add = (id) => {
    if (!ids.includes(id)) ids.push(id)
  }

  const isImm =
    /\bilr\b|visa|deport|home office|asylum|immigration|settled status|leave to remain|indefinite leave/.test(t)
  const isHous =
    /landlord|tenant|evict|mould|mold|section\s*21|section\s*8|homeless|\brents?\b|disrepair|tenancy|lock(?:ed)?(?:\s+\w+){0,2}\s*out/.test(
      t,
    )
  const isEmp = /employer|dismiss|fired|redundan|wages|unfair dismiss|tribunal|acas|sacked/.test(t)
  const isDebt = /debt|bailiff|ccj|creditor|county court judgment/.test(t)
  const isFam =
    /divorce|custody|child arrangement|child contact|domestic|non-molestation|separat|partner left/.test(t)
  const isMotoring =
    /driving ban|disqualif|banned from driving|motoring|highway code|in charge of (?:the )?vehicle|in control of (?:the )?vehicle|inflate (?:the )?tyres?|tyre pressure|turn(?:ing)? the engine/.test(
      t,
    )
  const isCons =
    !isMotoring &&
    /refund|faulty|trader|warranty|guarantee|consumer|gym membership|garage|washing machine|refuse to fix|broke down|dealer|fault codes?|\bbattery\b|bought.*\b(car|vehicle)\b|\bpurchased\b.*\b(car|vehicle)\b/.test(
      t,
    )
  const isCrime =
    isMotoring ||
    /sentenc|magistrates|arrest|charg(?:ed|e)|bail|police station|criminal|offence|cps|fraud|theft|assault/.test(t)

  // Only enter immigration when explicit imm signals — never as "none of the above"
  if (isImm) {
    if (/refus|reject|review|appeal/.test(t) || (/tribunal/.test(t) && isImm)) add('imm-challenge')
    if (/\bilr\b|indefinite leave|settlement|settled status/.test(t)) add('imm-settlement')
    if (/asylum|refugee|scared to go back|protect/.test(t)) add('imm-asylum')
    if (/family|spouse|partner|child|join/.test(t)) add('imm-family')
    if (/deport|remov|detain|return/.test(t)) add('imm-return')
    if (/character|suitability|criminal|conviction/.test(t)) add('imm-suitability')
    if (/adviser|solicitor|find|near me|regulated/.test(t) || mode === 'browse') add('imm-adviser')
    if (ids.length === 0) add('imm-general')
  }
  if (isCons) {
    if (/refund|cancel|return|chargeback/.test(t)) add('cons-refund')
    if (
      /faulty|broken|not as described|guarantee|warranty|broke down|bad service|refuse to fix|fault codes?|\bbattery\b/.test(
        t,
      )
    )
      add('cons-faulty')
    if (/trader|scam|mis-sell|unfair term|dealer|garage/.test(t)) add('cons-trader')
    if (!ids.some((i) => i.startsWith('cons-'))) add('cons-general')
  }
  if (isHous) {
    if (/evict|lock(?:ed)?(?:\s+\w+){0,2}\s*out|possession|section\s*21|section\s*8|bailiff/.test(t))
      add('hous-possession')
    if (/disrepair|mould|mold|damp|\brepairs?\b/.test(t)) add('hous-disrepair')
    if (/deposit|\brents?\b|arrears/.test(t)) add('hous-deposit')
    if (/homeless/.test(t)) add('hous-homeless')
    if (!ids.some((i) => i.startsWith('hous-'))) add('hous-general')
  }
  if (isEmp) {
    if (/dismiss|fired|sacked|constructive/.test(t)) add('emp-unfair')
    if (/wage|pay|holiday|contract|hours/.test(t)) add('emp-wages')
    if (/discriminat|harass|whistle/.test(t)) add('emp-discrim')
    if (/tribunal|acas|claim/.test(t) || ids.some((i) => i.startsWith('emp-'))) add('emp-tribunal')
    if (!ids.some((i) => i.startsWith('emp-'))) add('emp-general')
  }
  if (isDebt) {
    if (/bailiff|enforcement|warrant/.test(t)) add('debt-enforcement')
    if (/ccj|county court|judgment/.test(t)) add('debt-ccj')
    if (/afford|iva|bankruptcy|breathing/.test(t)) add('debt-solution')
    if (!ids.some((i) => i.startsWith('debt-'))) add('debt-general')
  }
  if (isFam) {
    if (/child|custody|contact|arrangement/.test(t)) add('fam-children')
    if (/divorce|separat|finances/.test(t)) add('fam-divorce')
    if (/domestic|abuse|injunction|non-molestation/.test(t)) add('fam-domestic')
    if (!ids.some((i) => i.startsWith('fam-'))) add('fam-general')
  }
  if (isCrime) {
    if (isMotoring || /driving ban|disqualif|in charge|in control|tyre|inflate|engine/.test(t))
      add('crime-motoring')
    if (/sentenc|magistrates|guilty|plea|conviction/.test(t)) add('crime-sentence')
    if (/arrest|charg(?:ed|e)|accused|police interview|bail/.test(t)) add('crime-accused')
    if (/victim|witness|assault|theft/.test(t)) add('crime-victim')
    if (!ids.some((i) => i.startsWith('crime-'))) add('crime-general')
  }

  // Neutral triage — do not default to immigration
  if (ids.length === 0) add('gen-advice')
  return ids.slice(0, 3)
}

export function domainForFrames(frameIds = []) {
  const id = frameIds[0] || ''
  if (id.startsWith('hous-')) return 'housing'
  if (id.startsWith('emp-')) return 'employment'
  if (id.startsWith('debt-')) return 'debt'
  if (id.startsWith('fam-')) return 'family'
  if (id.startsWith('cons-')) return 'consumer'
  if (id.startsWith('crime-')) return 'crime'
  if (id.startsWith('imm-')) return 'immigration'
  return null
}

export function loadWikiForDomain(domainId) {
  if (!domainId) return { pages: [], pageCount: 0 }
  if (domainId === 'immigration') return loadJson('src/data/immigrationWiki.json')
  return loadJson(`src/data/wikis/${domainId}Wiki.json`)
}

export function jurisdictionAllows(pageJurisdiction, sessionJurisdiction) {
  const pj = pageJurisdiction || 'UK'
  if (pj === 'UK' || pj === 'UK-wide' || pj === 'Unknown') return true
  if (sessionJurisdiction === 'Unknown') return true
  return pj === sessionJurisdiction
}

function scorePage(page, text, frameIds) {
  let score = 0
  if (page.id?.includes('sentinel')) return -1000
  const overlap = (page.frameIds || []).filter((f) => frameIds.includes(f))
  score += overlap.length * 12
  if (page.kind === 'pathway' && overlap.length) score += 10
  if (page.kind === 'entity' && overlap.length) score += 6
  if (page.kind === 'topic' && /^(work|employment|law|debt|benefits|money|housing|family)$/i.test(String(page.title || '').trim())) {
    score -= 8
  }
  for (const kw of page.keywords || []) {
    if (kw.length < 3) continue
    if (text.includes(kw)) score += kw.length > 5 ? 2 : 1
  }
  for (const sid of page.sourceIds || []) {
    if (sid.split('-').some((w) => w.length > 4 && text.includes(w))) score += 2
  }
  if (/refus|reject|appeal|review/.test(text) && /challenge|review|tribunal|appeal/.test(page.id + page.title.toLowerCase())) {
    score += 5
  }
  if (/\bilr\b|indefinite leave|settlement|settled/.test(text) && /settlement|ilr|indefinite|settled/.test(page.id)) {
    score += 6
  }
  if (/asylum|refugee|scared to go back|protect/.test(text) && /asylum|protect|refugee/.test(page.id + page.title.toLowerCase())) {
    score += 6
  }
  if (/family|spouse|partner|child/.test(text) && /family|partner|spouse/.test(page.id + page.title.toLowerCase())) {
    score += 4
  }
  if (/deport|remov|detain|return/.test(text) && /return|remov|detain/.test(page.id)) score += 5
  if (/adviser|solicitor|regulated|near me/.test(text) && /adviser/.test(page.id)) score += 5
  if (
    /driving ban|disqualif|in charge|tyre|inflate|engine|driveway|motoring/.test(text) &&
    /motoring|driving|highway|disqual|licence|parking|crime|police|accused/.test(
      `${page.id} ${page.title}`.toLowerCase(),
    )
  ) {
    score += 10
  }
  return score
}

/** Per-frame wiki lookup (mirrors matchWikiForFrames). */
export function matchWiki(wiki, text, frameIds, jurisdiction = 'EnglandWales', limit = 6) {
  const t = String(text).toLowerCase()
  const frames = frameIds.length ? frameIds : []
  if (!frames.length) return []
  const scored = (wiki.pages || [])
    .filter((p) => p.kind !== 'index')
    .filter((p) => jurisdictionAllows(p.jurisdiction, jurisdiction))
    .map((p) => ({ page: p, score: scorePage(p, t, frames) }))
    .filter((x) => x.score > 0 && x.page.primaryUrl)
    .sort((a, b) => b.score - a.score)

  const hits = []
  const seen = new Set()
  for (const fid of frames) {
    const row = scored.find(
      (x) => (x.page.frameIds || []).includes(fid) && !seen.has(x.page.id) && !x.page.id.includes('sentinel'),
    )
    if (row) {
      seen.add(row.page.id)
      hits.push({ ...row.page, score: row.score })
    }
    if (hits.length >= limit) break
  }
  for (const row of scored) {
    if (hits.length >= limit) break
    if (seen.has(row.page.id) || row.page.id.includes('sentinel')) continue
    seen.add(row.page.id)
    hits.push({ ...row.page, score: row.score })
  }
  return hits
}

/** Sources keyed by frame (mirrors sourcesByFrame). */
export function sourcesByFrame(wiki, text, frameIds, jurisdiction = 'EnglandWales', perFrame = 3) {
  const t = String(text).toLowerCase()
  const out = {}
  for (const fid of frameIds) {
    const scored = (wiki.pages || [])
      .filter((p) => p.kind !== 'index')
      .filter((p) => jurisdictionAllows(p.jurisdiction, jurisdiction))
      .filter((p) => !p.id.includes('sentinel'))
      .map((p) => ({ page: p, score: scorePage(p, t, [fid]) }))
      .filter((x) => x.score > 0 && x.page.primaryUrl)
      .sort((a, b) => b.score - a.score)
      .slice(0, perFrame)
    out[fid] = scored.map((x) => ({
      title: x.page.title,
      url_or_id: x.page.sourceIds?.[0] || x.page.id,
      jurisdiction: x.page.jurisdiction,
      snippet: (x.page.snippet || '').slice(0, 200),
      wikiId: x.page.id,
      kind: x.page.kind,
      score: x.score,
    }))
  }
  return out
}

export function keywordHits(catalogue, text, limit = 6) {
  const t = String(text).toLowerCase()
  return (catalogue.articles || [])
    .map((a) => {
      let score = 0
      for (const kw of a.keywords || []) {
        if (kw.length < 3) continue
        if (t.includes(kw)) score += kw.length > 5 ? 2 : 1
      }
      return { id: a.id, score }
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((h) => h.id)
}

export function hintCoverage(hints, idSet) {
  if (!hints?.length) return { hit: 0, total: 0, ratio: 1 }
  const hit = hints.filter((h) => [...idSet].some((id) => id.includes(h) || h.includes(id))).length
  return { hit, total: hints.length, ratio: hit / hints.length }
}

export function wikiIdSet(hits) {
  return new Set(hits.flatMap((p) => [...(p.sourceIds || []), p.id]))
}

/** Shape a solicitor-brief issues[] fragment the way buildSolicitorBrief does. */
export function buildBriefIssuesStub(frameIds, byFrame) {
  return frameIds.map((fid, i) => ({
    id: fid,
    rank: i === 0 ? 'primary' : 'alternative',
    frame_label: fid,
    plain_label: fid,
    why_this_frame: [`frame ${fid}`],
    unmet_constraints: [],
    urgency_flags: [],
    limitation_flags: [],
    candidate_sources: (byFrame[fid] || []).map((s) => ({
      title: s.title,
      url_or_id: s.url_or_id,
      jurisdiction: s.jurisdiction,
      snippet: s.snippet,
    })),
  }))
}

export function validateBriefIssues(issues) {
  const errors = []
  if (!Array.isArray(issues) || issues.length === 0) errors.push('issues empty')
  for (const issue of issues || []) {
    if (!issue.id) errors.push('issue missing id')
    if (!['primary', 'alternative'].includes(issue.rank)) errors.push(`${issue.id}: bad rank`)
    if (!Array.isArray(issue.candidate_sources)) errors.push(`${issue.id}: candidate_sources not array`)
    for (const s of issue.candidate_sources || []) {
      if (!s.title) errors.push(`${issue.id}: source missing title`)
      if (!s.url_or_id) errors.push(`${issue.id}: source missing url_or_id`)
      if (!s.jurisdiction) errors.push(`${issue.id}: source missing jurisdiction`)
    }
  }
  return errors
}

export function fileContains(rel, patterns) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  return patterns.every((p) => (typeof p === 'string' ? src.includes(p) : p.test(src)))
}
