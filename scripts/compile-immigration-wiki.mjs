#!/usr/bin/env node
/**
 * Phase 2 — compile raw UK Visas & Immigration scrapes into an interlinked
 * markdown wiki + derived JSON index for Phase 1 (LLM Wiki pattern).
 *
 * Deterministic compiler following wiki/immigration/WIKI.md ingest rules.
 * Optional: OPENROUTER_API_KEY is not required; this is rules-based synthesis.
 *
 * Usage:
 *   node scripts/compile-immigration-wiki.mjs
 *   node scripts/compile-immigration-wiki.mjs --check   # drift check only
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const RAW_ROOT = path.resolve(ROOT, '../LS R&D/05 Legal Knowledge/UK Visas and Immigration')
const WIKI_ROOT = path.join(ROOT, 'wiki/immigration')
const OUT_JSON = path.join(ROOT, 'src/data/immigrationWiki.json')
const MANIFEST = path.join(WIKI_ROOT, '_manifest.json')
const CHANGELOG = path.join(WIKI_ROOT, 'CHANGELOG.md')
const checkOnly = process.argv.includes('--check')

/** Frame → pathway routing (Phase 1 frame ids). */
const PATHWAYS = [
  {
    id: 'challenge-decision',
    frameIds: ['imm-challenge', 'imm-suitability'],
    title: 'Challenge a visa or leave decision',
    summary:
      'Pathways when a Home Office refusal, review, appeal, or tribunal is live. Signpost only — not advice.',
    match: /refus|reject|appeal|review|tribunal|reconsider|admin/,
    preferIds: [
      'ask-for-a-visa-administrative-review',
      'immigration-asylum-tribunal',
      'immigration-asylum-appeal-decisions',
      'upper-tribunal-immigration-asylum',
      'find-an-immigration-adviser',
    ],
  },
  {
    id: 'settlement-ilr',
    frameIds: ['imm-settlement'],
    title: 'Settlement / ILR / settled status',
    summary: 'Indefinite leave, settlement, and EU settled status signposts.',
    match: /indefinite|settlement|settled|ilr|permanent|long-residence/,
    preferIds: [
      'indefinite-leave-to-remain',
      'settled-status-eu-citizens-families',
      'long-residence',
      'find-an-immigration-adviser',
    ],
  },
  {
    id: 'asylum-protection',
    frameIds: ['imm-asylum'],
    title: 'Asylum / protection',
    summary: 'Claiming asylum, support, and related protection guidance.',
    match: /asylum|refugee|protect|humanitarian/,
    preferIds: ['claim-asylum', 'asylum-support', 'submit-new-evidence-asylum-claim', 'find-an-immigration-adviser'],
  },
  {
    id: 'family-partner',
    frameIds: ['imm-family'],
    title: 'Family / partner route',
    summary: 'Joining or remaining with family in the UK.',
    match: /family|spouse|partner|child|dependant/,
    preferIds: ['uk-family-visa', 'indefinite-leave-to-remain-family', 'family-permit', 'find-an-immigration-adviser'],
  },
  {
    id: 'return-removal',
    frameIds: ['imm-return'],
    title: 'Return / removal / detention',
    summary: 'Voluntary return, removal centres, and related status problems.',
    match: /deport|remov|detain|return-home|bail/,
    preferIds: [
      'return-home-voluntarily',
      'immigration-removal-centre',
      'immigration-reporting-centres',
      'find-an-immigration-adviser',
    ],
  },
  {
    id: 'find-adviser',
    frameIds: ['imm-adviser', 'imm-general', 'imm-suitability'],
    title: 'Find a regulated immigration adviser',
    summary: 'Directory and support when the immediate need is regulated help.',
    match: /adviser|solicitor|regulated|find-an-immigration/,
    preferIds: ['find-an-immigration-adviser'],
  },
  {
    id: 'work-study-visit',
    frameIds: ['imm-general', 'imm-challenge'],
    title: 'Work, study, and visit routes',
    summary: 'Common application routes that often sit beside refusal / adviser frames.',
    match: /student|skilled-worker|visit|sponsor|graduate/,
    preferIds: [
      'student-visa',
      'skilled-worker-visa',
      'standard-visitor',
      'uk-visa-sponsorship-employers',
      'check-uk-visa',
    ],
  },
]

const ENTITIES = [
  {
    id: 'ilr',
    title: 'Indefinite leave to remain (ILR)',
    aliases: ['ilr', 'indefinite leave', 'settlement'],
    match: /indefinite-leave|settlement|long-residence|settled-status/,
    frameIds: ['imm-settlement'],
  },
  {
    id: 'administrative-review',
    title: 'Administrative review',
    aliases: ['administrative review', 'admin review'],
    match: /administrative-review|reconsideration/,
    frameIds: ['imm-challenge'],
  },
  {
    id: 'asylum',
    title: 'Asylum / protection claim',
    aliases: ['asylum', 'refugee', 'protection'],
    match: /asylum|refugee|humanitarian-protection/,
    frameIds: ['imm-asylum'],
  },
  {
    id: 'family-visa',
    title: 'Family / partner visa',
    aliases: ['family visa', 'spouse', 'partner'],
    match: /family-visa|family-permit|indefinite-leave-to-remain-family/,
    frameIds: ['imm-family'],
  },
  {
    id: 'regulated-adviser',
    title: 'Regulated immigration adviser',
    aliases: ['adviser', 'OISC', 'solicitor'],
    match: /find-an-immigration-adviser/,
    frameIds: ['imm-adviser', 'imm-general'],
  },
]

function parseFrontmatter(raw) {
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
    meta[m[1]] = v
  }
  return { meta, body }
}

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('00 ') || name === 'README.md') continue
    const full = path.join(dir, name)
    const st = fs.statSync(full)
    if (st.isDirectory()) walk(full, acc)
    else if (name.endsWith('.md')) acc.push(full)
  }
  return acc
}

function hashFile(file) {
  const buf = fs.readFileSync(file)
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
}

function slugify(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true })
}

function writePage(file, front, body) {
  const lines = ['---']
  for (const [k, v] of Object.entries(front)) {
    if (Array.isArray(v)) {
      lines.push(`${k}:`)
      if (v.length === 0) lines.push('  []')
      else for (const item of v) lines.push(`  - ${JSON.stringify(item)}`)
    } else if (typeof v === 'string') {
      lines.push(`${k}: ${JSON.stringify(v)}`)
    } else {
      lines.push(`${k}: ${v}`)
    }
  }
  lines.push('---', '', body.trim(), '')
  ensureDir(path.dirname(file))
  fs.writeFileSync(file, lines.join('\n'))
}

function loadRawArticles() {
  const files = walk(RAW_ROOT)
  const articles = []
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8')
    const { meta, body } = parseFrontmatter(raw)
    const rel = path.relative(RAW_ROOT, file).replace(/\\/g, '/')
    const topic = rel.split('/')[0] || 'General'
    const id = path.basename(file, '.md')
    const title =
      meta.title || body.match(/^#\s+(.+)$/m)?.[1]?.trim() || id.replace(/-/g, ' ')
    const sourceUrl = meta.source_url || (meta.base_path ? `https://www.gov.uk${meta.base_path}` : '')
    const description = meta.description || ''
    const hash = hashFile(file)
    articles.push({
      id,
      title,
      topic,
      description,
      sourceUrl,
      path: rel,
      hash,
      jurisdiction: meta.jurisdiction === 'UK' || !meta.jurisdiction ? 'UK' : meta.jurisdiction,
      bodyPreview: body.replace(/^#.*$/m, '').replace(/>.*$/gm, '').trim().slice(0, 280),
    })
  }
  return articles
}

function detectContradictions(linked) {
  const flags = []
  const titles = linked.map((a) => a.title.toLowerCase())
  if (titles.some((t) => /can you|check if you can/.test(t)) && titles.some((t) => /cannot|can't|not eligible/.test(t))) {
    flags.push('Eligibility wording differs across linked sources — verify on GOV.UK.')
  }
  const feeLike = linked.filter((a) => /fee|cost|pay/.test(a.id + a.title.toLowerCase()))
  if (feeLike.length >= 2) {
    flags.push('Multiple fee-related pages linked — amounts may differ by route; verify current fees.')
  }
  return flags
}

function buildWiki(articles) {
  const now = new Date().toISOString()
  const pages = []

  // Topics
  const byTopic = new Map()
  for (const a of articles) {
    if (!byTopic.has(a.topic)) byTopic.set(a.topic, [])
    byTopic.get(a.topic).push(a)
  }

  for (const [topic, list] of [...byTopic.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const id = `topic-${slugify(topic)}`
    const primary = list.find((a) => a.sourceUrl) || list[0]
    const contradictions = detectContradictions(list)
    const frameIds = PATHWAYS.filter((p) => list.some((a) => p.match.test(a.id + a.title.toLowerCase()))).flatMap(
      (p) => p.frameIds,
    )
    const uniqueFrames = [...new Set(frameIds)]
    const links = list
      .slice(0, 12)
      .map((a) => `- [[entity-${a.id}]] · [${a.title}](${a.sourceUrl || '#'})`)
      .join('\n')
    const body = [
      `# ${topic}`,
      '',
      `> Compiled topic page · not legal advice · verify on GOV.UK`,
      '',
      `${list.length} linked primary sources under **${topic}**.`,
      '',
      '## Primary sources',
      '',
      links,
      '',
      '## Related pathways',
      '',
      ...PATHWAYS.filter((p) => uniqueFrames.some((f) => p.frameIds.includes(f))).map(
        (p) => `- [[pathway-${p.id}]] — ${p.title}`,
      ),
    ].join('\n')

    const file = path.join(WIKI_ROOT, 'topics', `${id}.md`)
    writePage(
      file,
      {
        kind: 'topic',
        id,
        title: topic,
        jurisdiction: 'UK',
        frame_ids: uniqueFrames,
        primary_url: primary?.sourceUrl || '',
        source_ids: list.map((a) => a.id),
        contradictions,
        compiled_at: now,
        status: 'compiled',
      },
      body,
    )
    pages.push({
      id,
      kind: 'topic',
      title: topic,
      jurisdiction: 'UK',
      frameIds: uniqueFrames,
      primaryUrl: primary?.sourceUrl || '',
      sourceIds: list.map((a) => a.id),
      sourceUrls: list.map((a) => a.sourceUrl).filter(Boolean),
      contradictions,
      snippet: `${list.length} GOV.UK pages on ${topic}.`,
      path: `topics/${id}.md`,
      keywords: [...topic.toLowerCase().split(/\W+/), ...list.slice(0, 8).flatMap((a) => a.id.split('-'))].filter(
        (w) => w.length > 2,
      ),
    })
  }

  // Pathways
  for (const p of PATHWAYS) {
    const preferred = p.preferIds
      .map((id) => articles.find((a) => a.id === id))
      .filter(Boolean)
    const scored = articles
      .map((a) => {
        let score = 0
        if (p.match.test(a.id + ' ' + a.title.toLowerCase() + ' ' + a.topic.toLowerCase())) score += 3
        if (p.preferIds.includes(a.id)) score += 8
        return { a, score }
      })
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score)
    const linked = [...new Map([...preferred, ...scored.map((x) => x.a)].map((a) => [a.id, a])).values()].slice(
      0,
      10,
    )
    const contradictions = detectContradictions(linked)
    const primary = linked.find((a) => a.sourceUrl) || linked[0]
    const body = [
      `# ${p.title}`,
      '',
      `> Pathway for frames: ${p.frameIds.join(', ')} · not legal advice`,
      '',
      p.summary,
      '',
      '## Signpost pack (primary sources)',
      '',
      ...linked.map((a) => `- [${a.title}](${a.sourceUrl || '#'}) — \`${a.id}\``),
      '',
      '## Related topics',
      '',
      ...[...new Set(linked.map((a) => a.topic))].map((t) => `- [[topic-${slugify(t)}]]`),
      '',
      '## Related entities',
      '',
      ...ENTITIES.filter((e) => e.frameIds.some((f) => p.frameIds.includes(f))).map(
        (e) => `- [[entity-${e.id}]] — ${e.title}`,
      ),
    ].join('\n')

    const id = `pathway-${p.id}`
    const file = path.join(WIKI_ROOT, 'pathways', `${id}.md`)
    writePage(
      file,
      {
        kind: 'pathway',
        id,
        title: p.title,
        jurisdiction: 'UK',
        frame_ids: p.frameIds,
        primary_url: primary?.sourceUrl || '',
        source_ids: linked.map((a) => a.id),
        contradictions,
        compiled_at: now,
        status: 'compiled',
      },
      body,
    )
    pages.push({
      id,
      kind: 'pathway',
      title: p.title,
      jurisdiction: 'UK',
      frameIds: [...p.frameIds],
      primaryUrl: primary?.sourceUrl || '',
      sourceIds: linked.map((a) => a.id),
      sourceUrls: linked.map((a) => a.sourceUrl).filter(Boolean),
      contradictions,
      snippet: p.summary,
      path: `pathways/${id}.md`,
      keywords: [...p.id.split('-'), ...p.frameIds, ...linked.flatMap((a) => a.id.split('-'))].filter(
        (w) => w.length > 2,
      ),
    })
  }

  // Entities (concept pages + thin stubs for key source ids used in trials)
  for (const e of ENTITIES) {
    const linked = articles.filter((a) => e.match.test(a.id)).slice(0, 8)
    const primary = linked.find((a) => a.sourceUrl) || linked[0]
    const contradictions = detectContradictions(linked)
    const id = `entity-${e.id}`
    const body = [
      `# ${e.title}`,
      '',
      `> Entity page · aliases: ${e.aliases.join(', ')} · not legal advice`,
      '',
      '## Primary sources',
      '',
      ...linked.map((a) => `- [${a.title}](${a.sourceUrl || '#'})`),
      '',
      '## Pathways',
      '',
      ...PATHWAYS.filter((p) => p.frameIds.some((f) => e.frameIds.includes(f))).map(
        (p) => `- [[pathway-${p.id}]] — ${p.title}`,
      ),
    ].join('\n')
    writePage(
      path.join(WIKI_ROOT, 'entities', `${id}.md`),
      {
        kind: 'entity',
        id,
        title: e.title,
        jurisdiction: 'UK',
        frame_ids: e.frameIds,
        primary_url: primary?.sourceUrl || '',
        source_ids: linked.map((a) => a.id),
        contradictions,
        compiled_at: now,
        status: 'compiled',
      },
      body,
    )
    pages.push({
      id,
      kind: 'entity',
      title: e.title,
      jurisdiction: 'UK',
      frameIds: [...e.frameIds],
      primaryUrl: primary?.sourceUrl || '',
      sourceIds: linked.map((a) => a.id),
      sourceUrls: linked.map((a) => a.sourceUrl).filter(Boolean),
      contradictions,
      snippet: `Concept: ${e.title}. Aliases: ${e.aliases.join(', ')}.`,
      path: `entities/${id}.md`,
      keywords: [...e.aliases.flatMap((a) => a.split(/\W+/)), ...linked.flatMap((a) => a.id.split('-'))].filter(
        (w) => w.length > 2,
      ),
    })
  }

  // Source-backed entity stubs for high-value catalogue ids (trial hints)
  const stubIds = [
    ...new Set(PATHWAYS.flatMap((p) => p.preferIds).concat(articles.slice(0, 0).map((a) => a.id))),
  ]
  for (const sid of stubIds) {
    const a = articles.find((x) => x.id === sid)
    if (!a) continue
    const id = `entity-${a.id}`
    if (pages.some((p) => p.id === id)) continue
    const frameIds = PATHWAYS.filter((p) => p.preferIds.includes(a.id) || p.match.test(a.id)).flatMap(
      (p) => p.frameIds,
    )
    const uniqueFrames = [...new Set(frameIds.length ? frameIds : ['imm-general'])]
    writePage(
      path.join(WIKI_ROOT, 'entities', `${id}.md`),
      {
        kind: 'entity',
        id,
        title: a.title,
        jurisdiction: a.jurisdiction || 'UK',
        frame_ids: uniqueFrames,
        primary_url: a.sourceUrl || '',
        source_ids: [a.id],
        contradictions: [],
        compiled_at: now,
        status: 'compiled',
      },
      [
        `# ${a.title}`,
        '',
        '> Source-backed entity stub · not legal advice',
        '',
        a.description || a.bodyPreview || '',
        '',
        a.sourceUrl ? `Primary: [${a.title}](${a.sourceUrl})` : '',
        '',
        `Topic: [[topic-${slugify(a.topic)}]]`,
      ].join('\n'),
    )
    pages.push({
      id,
      kind: 'entity',
      title: a.title,
      jurisdiction: a.jurisdiction || 'UK',
      frameIds: uniqueFrames,
      primaryUrl: a.sourceUrl || '',
      sourceIds: [a.id],
      sourceUrls: a.sourceUrl ? [a.sourceUrl] : [],
      contradictions: [],
      snippet: a.description || a.bodyPreview.slice(0, 160) || a.title,
      path: `entities/${id}.md`,
      keywords: a.id.split('-').filter((w) => w.length > 2),
    })
  }

  // Synthetic jurisdiction sentinel (must never leak into EnglandWales sessions)
  {
    const id = 'entity-scotland-only-sentinel'
    writePage(
      path.join(WIKI_ROOT, 'entities', `${id}.md`),
      {
        kind: 'entity',
        id,
        title: 'Scotland-only sentinel (eval)',
        jurisdiction: 'Scotland',
        frame_ids: ['imm-general', 'imm-challenge', 'imm-settlement', 'imm-asylum', 'imm-family', 'imm-adviser'],
        primary_url: 'https://www.gov.uk/browse/visas-immigration',
        source_ids: [],
        contradictions: ['Eval-only page — not for client display in E&W sessions.'],
        compiled_at: now,
        status: 'compiled',
      },
      [
        '# Scotland-only sentinel (eval)',
        '',
        'This page exists only to test jurisdiction hard-filters. It must not appear for England & Wales sessions.',
      ].join('\n'),
    )
    pages.push({
      id,
      kind: 'entity',
      title: 'Scotland-only sentinel (eval)',
      jurisdiction: 'Scotland',
      frameIds: ['imm-general', 'imm-challenge', 'imm-settlement', 'imm-asylum', 'imm-family', 'imm-adviser'],
      primaryUrl: 'https://www.gov.uk/browse/visas-immigration',
      sourceIds: [],
      sourceUrls: ['https://www.gov.uk/browse/visas-immigration'],
      contradictions: ['Eval-only page — not for client display in E&W sessions.'],
      snippet: 'Jurisdiction filter sentinel.',
      path: `entities/${id}.md`,
      keywords: ['scotland', 'sentinel', 'eval'],
    })
  }

  // Index
  const indexBody = [
    '# Immigration wiki index',
    '',
    `Compiled ${now} from ${articles.length} raw GOV.UK sources.`,
    '',
    '## Pathways',
    '',
    ...pages.filter((p) => p.kind === 'pathway').map((p) => `- [[${p.id}]] — ${p.title}`),
    '',
    '## Topics',
    '',
    ...pages.filter((p) => p.kind === 'topic').map((p) => `- [[${p.id}]] — ${p.title}`),
    '',
    '## Entities (sample)',
    '',
    ...pages
      .filter((p) => p.kind === 'entity' && !p.id.includes('sentinel'))
      .slice(0, 40)
      .map((p) => `- [[${p.id}]] — ${p.title}`),
    '',
    'See [[WIKI]] for compile agent rules.',
  ].join('\n')
  writePage(
    path.join(WIKI_ROOT, '_index.md'),
    {
      kind: 'index',
      id: 'index',
      title: 'Immigration wiki index',
      jurisdiction: 'UK',
      frame_ids: [],
      primary_url: 'https://www.gov.uk/browse/visas-immigration',
      source_ids: [],
      contradictions: [],
      compiled_at: now,
      status: 'compiled',
    },
    indexBody,
  )

  return { pages, compiledAt: now }
}

function writeManifest(articles, pages, compiledAt) {
  const manifest = {
    compiledAt,
    rawRoot: 'LS R&D/05 Legal Knowledge/UK Visas and Immigration',
    articleCount: articles.length,
    pageCount: pages.length,
    sources: Object.fromEntries(articles.map((a) => [a.path, a.hash])),
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2))
  return manifest
}

function appendChangelog(prev, next, articles) {
  const prevSources = prev?.sources || {}
  const changed = []
  const added = []
  for (const a of articles) {
    if (!(a.path in prevSources)) added.push(a.path)
    else if (prevSources[a.path] !== a.hash) changed.push(a.path)
  }
  const removed = Object.keys(prevSources).filter((p) => !articles.some((a) => a.path === p))
  if (!changed.length && !added.length && !removed.length && prev) {
    return { changed: 0, note: 'no raw drift' }
  }
  const stamp = new Date().toISOString().slice(0, 10)
  const block = [
    ``,
    `## ${stamp}`,
    '',
    `- Compiled ${next.pageCount} wiki pages from ${next.articleCount} raw sources.`,
    added.length ? `- Added sources (${added.length}): ${added.slice(0, 5).join(', ')}${added.length > 5 ? '…' : ''}` : null,
    changed.length
      ? `- Updated sources (${changed.length}): ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? '…' : ''}`
      : null,
    removed.length ? `- Removed sources (${removed.length}): ${removed.slice(0, 5).join(', ')}` : null,
    `- Index: \`src/data/immigrationWiki.json\``,
    '',
  ]
    .filter((x) => x !== null)
    .join('\n')

  let existing = ''
  if (fs.existsSync(CHANGELOG)) existing = fs.readFileSync(CHANGELOG, 'utf8')
  if (!existing.trim()) {
    existing = '# Immigration wiki changelog\n\nAppend-only log of compiles (maintain loop).\n'
  }
  fs.writeFileSync(CHANGELOG, existing.trimEnd() + '\n' + block)
  return { changed: changed.length + added.length + removed.length }
}

function writeJsonIndex(pages, compiledAt, articleCount) {
  const index = {
    collection: 'UK Visas and Immigration (compiled wiki)',
    pattern: 'llm-wiki',
    trialDomain: 'immigration',
    wikiRoot: 'wiki/immigration',
    compiledAt,
    articleCount,
    pageCount: pages.length,
    pages: pages.map((p) => ({
      id: p.id,
      kind: p.kind,
      title: p.title,
      jurisdiction: p.jurisdiction,
      frameIds: p.frameIds,
      primaryUrl: p.primaryUrl,
      sourceIds: p.sourceIds,
      sourceUrls: p.sourceUrls,
      contradictions: p.contradictions,
      snippet: p.snippet,
      path: p.path,
      keywords: [...new Set(p.keywords)].slice(0, 32),
    })),
  }
  ensureDir(path.dirname(OUT_JSON))
  fs.writeFileSync(OUT_JSON, JSON.stringify(index, null, 2))
}

// --- main ---
if (!fs.existsSync(RAW_ROOT)) {
  console.error(`Raw corpus missing: ${RAW_ROOT}`)
  process.exit(1)
}

const articles = loadRawArticles()
const prev = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null

if (checkOnly) {
  const drift = []
  const prevSources = prev?.sources || {}
  for (const a of articles) {
    if (prevSources[a.path] !== a.hash) drift.push(a.path)
  }
  for (const p of Object.keys(prevSources)) {
    if (!articles.some((a) => a.path === p)) drift.push(`removed:${p}`)
  }
  if (!fs.existsSync(OUT_JSON)) drift.push('missing:immigrationWiki.json')
  if (drift.length) {
    console.error(`Wiki drift: ${drift.length} source(s) out of date. Run npm run wiki:compile`)
    process.exit(1)
  }
  console.log('Wiki manifest in sync with raw sources.')
  process.exit(0)
}

ensureDir(path.join(WIKI_ROOT, 'topics'))
ensureDir(path.join(WIKI_ROOT, 'pathways'))
ensureDir(path.join(WIKI_ROOT, 'entities'))

// Preserve WIKI.md
if (!fs.existsSync(path.join(WIKI_ROOT, 'WIKI.md'))) {
  console.warn('WIKI.md missing — recreate compile rules before relying on agent ingest.')
}

const { pages, compiledAt } = buildWiki(articles)
const manifest = writeManifest(articles, pages, compiledAt)
appendChangelog(prev, manifest, articles)
writeJsonIndex(pages, compiledAt, articles.length)

console.log(
  `Compiled ${pages.length} wiki pages from ${articles.length} sources → ${path.relative(ROOT, WIKI_ROOT)} + ${path.relative(ROOT, OUT_JSON)}`,
)
