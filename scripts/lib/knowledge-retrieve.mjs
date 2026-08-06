/**
 * Multi-layer knowledge retrieve for LLM orchestration.
 * Order: Dworkin coherence wiki → legal_shaman Areas/Reference/Getting Help → catalogues/CRA → thin raw fallback.
 */
import fs from 'node:fs'
import path from 'node:path'
import { COHERENCE_ROOT } from './knowledge-fs.mjs'

const DEFAULT_WIKI_INDEX =
  '/home/pravda/Projects/Legal Shaman/Signpost/web/data/wiki-index.json'
const DEFAULT_LEGAL_SHAMAN = '/home/pravda/Projects/legal_shaman'

const DOMAIN_WIKIS = [
  'consumer',
  'immigration',
  'housing',
  'employment',
  'debt',
  'family',
  'crime',
]

const MATTER_DOMAIN = {
  consumer: 'consumer',
  immigration: 'immigration',
  housing: 'housing',
  employment: 'employment',
  debt: 'debt',
  family: 'family',
  crime: 'crime',
  personal_injury: 'crime',
}

const DWORKIN_BOOST = { rule: 18, principle: 12, policy: 6 }
const AUTHORITY_BOOST = { primary: 14, secondary: 8, tertiary: 3 }

/** @type {{ domainPages: any[]; guides: any[]; signpost: any[]; cra: any[]; loaded: boolean }} */
const cache = {
  domainPages: [],
  guides: [],
  signpost: [],
  cra: [],
  loaded: false,
}

function envPath(key, fallback) {
  return process.env[key] || fallback
}

function clip(text, max = 280) {
  const t = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (t.length <= max) return t
  return `${t.slice(0, max - 1).trim()}…`
}

function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9£\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
}

function uniqueTokens(text, limit = 40) {
  const seen = new Set()
  const out = []
  for (const t of tokens(text)) {
    if (seen.has(t)) continue
    seen.add(t)
    out.push(t)
    if (out.length >= limit) break
  }
  return out
}

function scoreText(haystack, queryTokens) {
  if (!haystack || !queryTokens.length) return 0
  const h = haystack.toLowerCase()
  let score = 0
  for (const t of queryTokens) {
    if (h.includes(t)) score += t.length >= 6 ? 3 : 2
  }
  return score
}

function loadJson(filePath) {
  if (!fs.existsSync(filePath)) return null
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

export function ensureKnowledgeLoaded() {
  if (cache.loaded) return cache

  const wikiDir = path.join(COHERENCE_ROOT, 'src/data/wikis')
  for (const id of DOMAIN_WIKIS) {
    const data = loadJson(path.join(wikiDir, `${id}Wiki.json`))
    if (!data?.pages) continue
    for (const page of data.pages) {
      cache.domainPages.push({
        ...page,
        domainId: data.domainId || id,
        layer: 'dworkin-wiki',
      })
    }
  }

  const guides = loadJson(path.join(COHERENCE_ROOT, 'src/data/catalogues/wiki-guides.json'))
  if (guides?.articles) {
    cache.guides = guides.articles.map((a) => ({
      id: a.id,
      title: a.title,
      snippet: a.bodyPreview || a.description || '',
      url: a.sourceUrl || '',
      authority: a.authority || 'secondary',
      dworkinKind: a.dworkinKind || null,
      keywords: a.keywords || [],
      path: a.path || '',
      layer: 'dworkin-guides',
    }))
  }

  const indexPath = envPath('LEGAL_SHAMAN_WIKI_INDEX', DEFAULT_WIKI_INDEX)
  const index = loadJson(indexPath)
  if (index?.pages) {
    cache.signpost = index.pages
      .filter((p) => {
        const cat = String(p.category || '')
        const rel = String(p.relativePath || p.id || '')
        if (/^Directory\b/i.test(cat) || /\/Directory\//i.test(rel) || /^Directory\//i.test(rel)) {
          return false
        }
        return (
          /^(Areas|Reference|Getting Help)/i.test(rel) ||
          [
            'Consumer Rights',
            'Home and Housing',
            'Immigration and Citizenship',
            'Work and Employment',
            'Money, Benefits and Debt',
            'Family and Relationships',
            'Crime and Police',
            'Courts and Disputes',
            'Health and Injury',
            'Getting Help',
            'Concepts',
            'Regulations',
            'Courts',
          ].includes(cat)
        )
      })
      .map((p) => ({
        id: p.id,
        title: p.title,
        snippet: p.summary || p.keyInformation || clip(p.content, 240),
        url: '',
        authority: 'secondary',
        dworkinKind: null,
        category: p.category,
        path: p.relativePath || p.id,
        layer: 'legal-shaman',
        keywords: tokens(`${p.title} ${p.summary || ''} ${p.category || ''}`).slice(0, 20),
      }))
  }

  const legalRoot = envPath('LEGAL_SHAMAN_ROOT', DEFAULT_LEGAL_SHAMAN)
  const craFromVault = loadJson(path.join(legalRoot, 'data/primary-law/cra-goods-remedies.json'))
  const craLocal = loadJson(path.join(COHERENCE_ROOT, 'src/data/primaryLaw/craGoodsRemedies.json'))
  const cra = craFromVault?.sections?.length ? craFromVault : craLocal
  if (cra?.sections) {
    cache.cra = cra.sections.map((s) => ({
      id: `cra-${s.id}`,
      title: s.label,
      snippet: s.summary,
      url: s.url,
      authority: 'primary',
      dworkinKind: 'rule',
      layer: 'primary-law',
      raw: s.raw || '',
      keywords: tokens(`${s.label} ${s.summary}`),
    }))
  }

  cache.loaded = true
  return cache
}

function matterBoost(item, matterType, frameIds = []) {
  let boost = 0
  const domain = MATTER_DOMAIN[matterType]
  if (domain && item.domainId === domain) boost += 20
  if (Array.isArray(item.frameIds) && frameIds.length) {
    if (item.frameIds.some((f) => frameIds.includes(f))) boost += 16
  }
  const blob = `${item.title || ''} ${item.path || ''} ${item.category || ''}`.toLowerCase()
  if (matterType === 'consumer' && /consumer|faulty|refund|car|goods|cra/.test(blob)) boost += 10
  if (matterType === 'immigration' && /immigration|visa|asylum|ilr/.test(blob)) boost += 10
  if (matterType === 'housing' && /housing|landlord|tenant|evict/.test(blob)) boost += 10
  if (matterType === 'employment' && /employment|work|dismiss|wage/.test(blob)) boost += 10
  if (
    (matterType === 'crime' || frameIds.some((f) => String(f).startsWith('crime-'))) &&
    /driving|motoring|highway|disqualif|licence|parking|tyre|vehicle insurance|in charge/.test(blob)
  ) {
    boost += 28
  }
  if (/motoring offences|highway code|disqualif/.test(blob)) boost += 20
  if (/^driving and parking$/i.test(String(item.category || ''))) boost += 16
  if (matterType === 'crime' && /consumer rights|faulty goods|refund|credit card|insolvency|cra s\./.test(blob)) {
    boost -= 40
  }
  return boost
}

function rankPool(pool, queryTokens, matterType, frameIds, limit) {
  const scored = []
  for (const item of pool) {
    const hay = [
      item.title,
      item.snippet,
      ...(item.keywords || []),
      item.path,
      item.category,
      ...(item.frameIds || []),
    ].join(' ')
    let score = scoreText(hay, queryTokens)
    if (score <= 0 && !matterBoost(item, matterType, frameIds)) continue
    score += matterBoost(item, matterType, frameIds)
    score += DWORKIN_BOOST[item.dworkinKind] || 0
    score += AUTHORITY_BOOST[item.authority] || 0
    if (item.layer === 'dworkin-wiki') score += 8
    if (item.layer === 'dworkin-guides') score += 5
    if (item.layer === 'primary-law') score += 10
    if (score < 6) continue
    scored.push({ item, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map(({ item, score }) => ({
    title: item.title,
    snippet: clip(item.snippet || item.title, 320),
    url: item.url || item.primaryUrl || '',
    authority: item.authority || 'secondary',
    dworkinKind: item.dworkinKind || null,
    layer: item.layer,
    id: item.id,
    score,
  }))
}

/** Thin raw fallback when wiki hits are sparse. */
function rawFallback(queryTokens, matterType, limit = 2) {
  const root = envPath('LEGAL_SHAMAN_ROOT', DEFAULT_LEGAL_SHAMAN)
  const dirs =
    matterType === 'consumer'
      ? ['citizens-advice', 'govuk', 'legislation-govuk']
      : matterType === 'immigration'
        ? ['govuk', 'citizens-advice']
        : matterType === 'crime'
          ? ['govuk', 'citizens-advice', 'sentencing-council']
          : ['citizens-advice', 'govuk']

  const hits = []
  for (const dir of dirs) {
    const base = path.join(root, 'raw', dir)
    if (!fs.existsSync(base)) continue
    // Shallow scan only — first-level md files + one nested level
    const walk = (folder, depth) => {
      if (hits.length >= limit || depth > 2) return
      let entries = []
      try {
        entries = fs.readdirSync(folder, { withFileTypes: true })
      } catch {
        return
      }
      for (const ent of entries) {
        if (hits.length >= limit) break
        const full = path.join(folder, ent.name)
        if (ent.isDirectory()) {
          walk(full, depth + 1)
          continue
        }
        if (!ent.name.endsWith('.md')) continue
        const nameScore = scoreText(ent.name, queryTokens)
        if (nameScore < 4) continue
        let body = ''
        try {
          body = fs.readFileSync(full, 'utf8').slice(0, 1200)
        } catch {
          continue
        }
        const bodyScore = scoreText(body, queryTokens)
        if (nameScore + bodyScore < 8) continue
        hits.push({
          title: ent.name.replace(/\.md$/, '').replace(/-/g, ' '),
          snippet: clip(body.replace(/^#+\s*/m, ''), 280),
          url: '',
          authority: dir === 'legislation-govuk' || dir === 'govuk' ? 'primary' : 'secondary',
          dworkinKind: 'rule',
          layer: 'raw-fallback',
          id: `raw:${dir}/${ent.name}`,
          score: nameScore + bodyScore,
        })
      }
    }
    walk(base, 0)
  }
  return hits.slice(0, limit)
}

/**
 * Retrieve authority-weighted snippets for LLM grounding.
 * @param {{ query: string; matterType?: string; frameIds?: string[]; limit?: number }} opts
 */
export function retrieveKnowledge({ query, matterType = 'unknown', frameIds = [], limit = 10 } = {}) {
  ensureKnowledgeLoaded()
  const queryTokens = uniqueTokens(query, 48)
  if (!queryTokens.length) return []

  const domainLimit = Math.max(4, Math.ceil(limit * 0.45))
  const guideLimit = Math.max(3, Math.ceil(limit * 0.25))
  const shamanLimit = Math.max(2, Math.ceil(limit * 0.2))
  const craLimit =
    matterType === 'crime' || frameIds.some((f) => String(f).startsWith('crime-'))
      ? 0
      : matterType === 'consumer' || /\bcar\b|refund|faulty|repair|reject/.test(query.toLowerCase())
        ? 3
        : 1

  const domainHits = rankPool(cache.domainPages, queryTokens, matterType, frameIds, domainLimit)
  const guideHits = rankPool(cache.guides, queryTokens, matterType, frameIds, guideLimit)
  const shamanHits = rankPool(cache.signpost, queryTokens, matterType, frameIds, shamanLimit)
  const craHits =
    craLimit > 0 ? rankPool(cache.cra, queryTokens, matterType, frameIds, craLimit) : []

  const merged = []
  const seen = new Set()
  for (const hit of [...domainHits, ...craHits, ...guideHits, ...shamanHits]) {
    const key = (hit.title || hit.id || '').toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    merged.push(hit)
  }

  if (merged.length < 4) {
    for (const hit of rawFallback(queryTokens, matterType, 3)) {
      const key = (hit.title || hit.id || '').toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(hit)
    }
  }

  merged.sort((a, b) => b.score - a.score)
  return merged.slice(0, limit)
}

export function knowledgeStats() {
  ensureKnowledgeLoaded()
  return {
    domainPages: cache.domainPages.length,
    guides: cache.guides.length,
    signpost: cache.signpost.length,
    cra: cache.cra.length,
    wikiIndex: envPath('LEGAL_SHAMAN_WIKI_INDEX', DEFAULT_WIKI_INDEX),
    legalShamanRoot: envPath('LEGAL_SHAMAN_ROOT', DEFAULT_LEGAL_SHAMAN),
    coherenceRoot: COHERENCE_ROOT,
  }
}
