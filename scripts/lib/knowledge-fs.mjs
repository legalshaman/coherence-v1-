/**
 * Shared filesystem helpers for Legal Knowledge indexing / wiki compile.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const COHERENCE_ROOT = path.resolve(__dirname, '../..')
export const LEGAL_KNOWLEDGE_ROOT = path.resolve(
  COHERENCE_ROOT,
  '../LS R&D/05 Legal Knowledge',
)

export function parseFrontmatter(raw) {
  if (!raw.startsWith('---')) return { meta: {}, body: raw }
  const end = raw.indexOf('\n---', 3)
  if (end < 0) return { meta: {}, body: raw }
  const fm = raw.slice(3, end).trim()
  const body = raw.slice(end + 4).trim()
  const meta = {}
  for (const line of fm.split('\n')) {
    const m = line.match(/^(\w[\w_]*)\s*:\s*(.*)$/)
    if (!m) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    // Handle simple YAML lists dumped as block (skip); keep scalar strings
    if (v === '' || v === '|' || v === '>') continue
    if (v.startsWith('[') && v.endsWith(']')) {
      try {
        meta[m[1]] = JSON.parse(v.replace(/'/g, '"'))
      } catch {
        meta[m[1]] = v
      }
      continue
    }
    meta[m[1]] = v
  }
  return { meta, body }
}

export function shouldSkipKnowledgeFile(name, parts = []) {
  if (name.startsWith('.')) return true
  if (name === 'README.md' || name === 'index.md' || name === '_index.md') return true
  if (name.startsWith('00 ') && name.includes('Hub')) return true
  if (parts.includes('_Meta')) return true
  return false
}

export function walkMarkdown(dir, acc = [], rootParts = []) {
  if (!fs.existsSync(dir)) return acc
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    const st = fs.statSync(full)
    if (st.isDirectory()) {
      if (name === '_Meta' || name.startsWith('.')) continue
      walkMarkdown(full, acc, [...rootParts, name])
    } else if (name.endsWith('.md')) {
      if (shouldSkipKnowledgeFile(name, rootParts)) continue
      acc.push(full)
    }
  }
  return acc
}

export function hashFile(file) {
  const buf = fs.readFileSync(file)
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
}

export function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true })
}

export function extractKeywords({ slug, title, topic, tags, body }) {
  const headingWords = [...(body || '').matchAll(/^#+\s+(.+)$/gm)].flatMap((m) =>
    m[1].toLowerCase().split(/\W+/),
  )
  const tagWords = Array.isArray(tags)
    ? tags.flatMap((t) => String(t).toLowerCase().split(/\W+/))
    : typeof tags === 'string'
      ? tags.toLowerCase().split(/\W+/)
      : []
  const words = [
    ...String(slug || '').split('-'),
    ...String(title || '')
      .toLowerCase()
      .split(/\W+/),
    ...String(topic || '')
      .toLowerCase()
      .split(/\W+/),
    ...headingWords,
    ...tagWords,
  ].filter((w) => w.length > 2)
  return Array.from(new Set(words)).slice(0, 32)
}

/** Knowledge raw/ tree (sibling of R&D) — used to resolve `raw/...` Sources cites. */
export const KNOWLEDGE_RAW_ROOT = path.resolve(
  COHERENCE_ROOT,
  '../../Knowledge/raw',
)

const SOURCE_LINE_RE =
  /^\s*-\s+\*\*(.+?)\*\*\s*—\s*(?:\[([^\]]+)\]\(([^)]+)\))?\s*(?:—\s*`([^`]+)`)?/
const RAW_ONLY_RE = /`(raw\/[^`]+)`/g
const URL_RE = /https?:\/\/[^\s<>"']+/g

/** Prefer official / secondary advice sites over firm commentary when picking one URL. */
function sourceUrlRank(url) {
  const u = String(url || '').toLowerCase()
  if (!u) return 99
  if (u.includes('legislation.gov.uk')) return 0
  if (u.includes('gov.uk') || u.includes('justice.gov.uk')) return 1
  if (u.includes('citizensadvice.org.uk')) return 2
  if (u.includes('advicenow.org.uk')) return 3
  if (u.includes('lawhive.co.uk') || u.includes('taylorrose.co.uk') || u.includes('taylor-rose.co.uk'))
    return 8
  return 5
}

/**
 * Read `url` / `source_url` from a Knowledge raw/*.md frontmatter file.
 * @param {string} rawRel e.g. raw/citizens-advice/work-redundancy.md
 */
export function urlFromRawPath(rawRel) {
  if (!rawRel) return ''
  const rel = String(rawRel).replace(/^raw\//, '').replace(/\\/g, '/')
  const file = path.join(KNOWLEDGE_RAW_ROOT, rel)
  if (!fs.existsSync(file)) return ''
  try {
    const { meta } = parseFrontmatter(fs.readFileSync(file, 'utf8'))
    return String(meta.source_url || meta.url || '').trim()
  } catch {
    return ''
  }
}

/**
 * Parse one Sources bullet for a live URL (handles nested [] in link text).
 * @param {string} line
 * @returns {{ url: string, rawPath: string }}
 */
export function parseSourceBullet(line) {
  const trimmed = String(line || '').trim()
  let url = ''
  let rawPath = ''
  const m = trimmed.match(SOURCE_LINE_RE)
  if (m) {
    url = (m[3] || '').trim()
    rawPath = (m[4] || '').trim()
  }
  if (!url) {
    const urls = trimmed.match(URL_RE) || []
    url = (urls[0] || '').replace(/[.,;:]+$/, '')
  }
  if (!rawPath) {
    const raws = [...trimmed.matchAll(RAW_ONLY_RE)].map((x) => x[1])
    rawPath = raws[0] || ''
  }
  // Reconstruct Lawhive/Taylor Rose URL from raw path when file/FM missing
  if (!url && rawPath) {
    url = urlFromRawPath(rawPath)
  }
  if (!url && rawPath) {
    url = reconstructFirmUrlFromRaw(rawPath)
  }
  return { url, rawPath }
}

/**
 * Best-effort URL from raw/lawhive|taylor-rose filename when raw file is missing.
 * @param {string} rawRel
 */
export function reconstructFirmUrlFromRaw(rawRel) {
  const rel = String(rawRel || '')
    .replace(/^raw\//, '')
    .replace(/\\/g, '/')
  const m = rel.match(/^(lawhive|taylor-rose)\/(.+)\.md$/i)
  if (!m) return ''
  const host =
    m[1].toLowerCase() === 'lawhive'
      ? 'https://lawhive.co.uk/knowledge-hub'
      : 'https://www.taylor-rose.co.uk/posts'
  const slug = m[2].replace(/_/g, '-')
  return `${host}/${slug}`
}

/**
 * Parse ## Sources for live URLs (markdown links or raw/ → frontmatter url).
 * Returns candidates sorted by authority preference (best first).
 * @param {string} body
 * @returns {string[]}
 */
export function extractSourceUrlsFromBody(body) {
  if (!body || !body.includes('## Sources')) return []
  // JS split limit = max array length; use 2 to get [before, after]
  let section = body.split('## Sources', 2)[1] || ''
  if (section.includes('\n## ')) section = section.split('\n## ', 2)[0]
  /** @type {{ url: string, rank: number }[]} */
  const found = []
  const seen = new Set()

  // Wikilink stub: "- See Sources on [[Title]]"
  const wikiLink = section.match(/See Sources on\s*\[\[([^\]]+)\]\]/i)
  if (wikiLink) {
    // resolved later by backfill script; leave empty here
  }

  for (const line of section.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('-')) continue

    let { url } = parseSourceBullet(trimmed)
    if (!url || seen.has(url)) continue
    seen.add(url)
    found.push({ url, rank: sourceUrlRank(url) })
  }

  found.sort((a, b) => a.rank - b.rank)
  return found.map((f) => f.url)
}

/**
 * Resolve a single primary sourceUrl for a knowledge article.
 * Frontmatter wins unless empty; otherwise best ## Sources link (or raw/ url).
 */
export function resolveSourceUrl(meta, body) {
  if (meta.unresolvable === true || meta.unresolvable === 'true') return ''
  const fromMeta =
    meta.source_url ||
    meta.url ||
    (meta.base_path ? `https://www.gov.uk${meta.base_path}` : '')
  if (fromMeta) return String(fromMeta).trim()
  const fromBody = extractSourceUrlsFromBody(body)
  return fromBody[0] || ''
}

export function articleFromFile(file, collectionRoot, collectionMeta) {
  const raw = fs.readFileSync(file, 'utf8')
  const { meta, body } = parseFrontmatter(raw)
  const rel = path.relative(collectionRoot, file).replace(/\\/g, '/')
  // Quarantine is not first-class catalogue content
  if (rel.split('/').includes('_quarantine')) {
    return null
  }
  if (meta.unresolvable === true || meta.unresolvable === 'true') {
    return null
  }
  const slug = path.basename(file, '.md')
  // Nested folders keep first segment; flat scrapes use slug prefix (e.g. housing-*)
  // Prefer explicit topic / wiki_area from frontmatter (Wiki Guides).
  const topicFromMeta =
    meta.topic ||
    (typeof meta.wiki_area === 'string' ? meta.wiki_area.split(' / ')[0] : '') ||
    ''
  const topic = topicFromMeta
    ? topicFromMeta
    : rel.includes('/')
      ? rel.split('/')[0]
      : slug.split('-')[0] || 'General'
  const title =
    meta.title ||
    body.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
    slug.replace(/-/g, ' ')
  const sourceUrl = resolveSourceUrl(meta, body)
  const description = meta.description || ''
  const id = `${collectionMeta.id}__${slugify(rel.replace(/\.md$/, ''))}`
  const keywords = extractKeywords({
    slug,
    title,
    topic,
    tags: meta.tags,
    body: body.slice(0, 4000),
  })

  const fmAuthority = String(meta.authority || '').toLowerCase()
  const authority =
    fmAuthority === 'primary' || fmAuthority === 'secondary' || fmAuthority === 'tertiary'
      ? fmAuthority
      : collectionMeta.authority

  return {
    id,
    slug,
    title,
    topic,
    description,
    sourceUrl,
    path: rel,
    collectionId: collectionMeta.id,
    authority,
    jurisdiction: meta.jurisdiction || 'UK',
    dworkinKind: meta.dworkin_kind || null,
    dworkinConfidence: meta.dworkin_confidence ? Number(meta.dworkin_confidence) : null,
    gapTier: meta.gap_tier || null,
    guidanceRole: meta.guidance_role || null,
    unresolvable: meta.unresolvable === true || meta.unresolvable === 'true',
    keywords,
    hash: hashFile(file),
    bodyPreview: body
      .replace(/^#.*$/m, '')
      .replace(/>.*$/gm, '')
      .trim()
      .slice(0, 280),
  }
}
