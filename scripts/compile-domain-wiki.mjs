#!/usr/bin/env node
/**
 * Compile a domain wiki from Legal Knowledge catalogues.
 *
 * Usage:
 *   node scripts/compile-domain-wiki.mjs --domain housing
 *   node scripts/compile-domain-wiki.mjs --all
 *   node scripts/compile-domain-wiki.mjs --domain immigration --check
 *   node scripts/compile-domain-wiki.mjs --all --llm   # LLM-enrich OSLAW sections when OPENROUTER_API_KEY set
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AUTHORITY_WEIGHT, getCollection } from './lib/collections.mjs'
import {
  buildToolPage,
  discoverInteractiveTools,
  toolsForPathway,
} from './lib/interactive-tools.mjs'
import { openRouterConfig } from './lib/openrouter.mjs'
import {
  buildRuleBasedOslaw,
  enrichOslawWithLlm,
  formatOslawMarkdown,
  oslawToJsonFields,
} from './lib/wiki-oslaw.mjs'
import {
  COHERENCE_ROOT,
  ensureDir,
  slugify,
} from './lib/knowledge-fs.mjs'
import {
  isFirmOnlyWikiGuide,
  isOffDomainOfficialNoise,
  isWikiGuideArticle,
  firmHubBelongsToDomain,
  topicBelongsToDomain,
  excludeFromPathwaySources,
  isGapTierCommentary,
  mergedExcludeTopics,
  pickPrimaryCite,
  effectiveCiteAuthority,
} from './lib/primary-guard.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DOMAIN_IDS = [
  'immigration',
  'housing',
  'employment',
  'debt',
  'family',
  'consumer',
  'crime',
]
const CATALOGUE_DIR = path.join(COHERENCE_ROOT, 'src/data/catalogues')
const WIKI_JSON_DIR = path.join(COHERENCE_ROOT, 'src/data/wikis')

async function loadDomain(id) {
  const mod = await import(`./lib/domains/${id}.mjs`)
  return mod.default
}

function parseArgs(argv) {
  const checkOnly = argv.includes('--check')
  const all = argv.includes('--all')
  const noEnrich = argv.includes('--no-enrich')
  const useLlm = argv.includes('--llm')
  const i = argv.indexOf('--domain')
  const domainId = i >= 0 ? argv[i + 1] : ''
  return { checkOnly, all, domainId, enrich: !noEnrich, useLlm }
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

function wikiGuideBelongsToDomain(article, domain) {
  const areas = domain.wikiGuideAreas
  if (!areas?.length) return false
  const hay = `${article.path || ''}\n${article.topic || ''}`
  return areas.some((area) => hay.includes(area))
}

function loadArticlesForDomain(domain) {
  const articles = []
  for (const cid of domain.sourceCollections) {
    const file = path.join(CATALOGUE_DIR, `${cid}.json`)
    if (!fs.existsSync(file)) {
      console.warn(`Missing catalogue ${cid}.json — run index:knowledge --all`)
      continue
    }
    const cat = JSON.parse(fs.readFileSync(file, 'utf8'))
    const coll = getCollection(cid)
    for (const a of cat.articles || []) {
      const blob = `${a.id} ${a.slug || ''} ${a.title} ${a.topic} ${a.sourceUrl || ''} ${a.path || ''} ${(a.keywords || []).join(' ')} ${a.description || ''}`
      // wiki-guides: path/wiki_area gate only (kills cross-domain keyword bleed)
      if (cid === 'wiki-guides') {
        if (!wikiGuideBelongsToDomain(a, domain)) continue
      } else if (!domain.articleMatch.test(blob)) {
        continue
      }
      if (domain.articleExclude?.test(blob)) continue
      // Citizenship/Highway GOV.UK scrape must not seed housing/debt/etc.
      if (isOffDomainOfficialNoise(a, domain.id)) continue
      if (cid === 'govuk' && domain.id !== 'immigration' && /^(citizenship|highway-code)$/i.test(a.topic || ''))
        continue
      // Lawhive/Taylor Rose topic hubs only on their owning domain
      if (!firmHubBelongsToDomain({ ...a, collectionId: cid }, domain.id)) continue
      // Drop unresolvable / quarantined-style gap C if any slip through
      if (a.unresolvable || String(a.gap_tier || a.gapTier || '').toUpperCase() === 'C') continue
      const authority = a.authority || coll?.authority || 'secondary'
      let authorityWeight = AUTHORITY_WEIGHT[authority] ?? 0.5
      // Firm-only / gap-B wiki-guides rank like tertiary
      if (
        isFirmOnlyWikiGuide({ ...a, collectionId: cid, authority }) ||
        isGapTierCommentary({ ...a, collectionId: cid })
      ) {
        authorityWeight = AUTHORITY_WEIGHT.tertiary
      } else if (cid === 'wiki-guides') {
        authorityWeight = Math.min(authorityWeight, 0.55)
      }
      articles.push({
        ...a,
        collectionId: a.collectionId || cid,
        shortId: a.slug || a.id.split('__').pop(),
        authority,
        authorityWeight,
      })
    }
  }
  // Prefer higher authority, then title
  articles.sort(
    (a, b) =>
      (b.authorityWeight || 0) - (a.authorityWeight || 0) || a.title.localeCompare(b.title),
  )
  // Cap while keeping at least some per collection
  if (articles.length > domain.maxArticles) {
    const kept = []
    const per = Math.max(40, Math.floor(domain.maxArticles / domain.sourceCollections.length))
    const byColl = new Map()
    for (const a of articles) {
      const list = byColl.get(a.collectionId) || []
      if (list.length < per) {
        list.push(a)
        byColl.set(a.collectionId, list)
      }
    }
    for (const list of byColl.values()) kept.push(...list)
    for (const a of articles) {
      if (kept.length >= domain.maxArticles) break
      if (!kept.includes(a)) kept.push(a)
    }
    return kept.slice(0, domain.maxArticles)
  }
  return articles
}

function detectContradictions(linked, domainId = '') {
  const flags = []
  const titles = linked.map((a) => a.title.toLowerCase())
  if (
    titles.some((t) => /can you|check if you can/.test(t)) &&
    titles.some((t) => /cannot|can't|not eligible/.test(t))
  ) {
    flags.push('Eligibility wording differs across linked sources — verify on primary official pages.')
  }
  const clean = linked.filter((a) => !isOffDomainOfficialNoise(a, domainId))
  const authorities = new Set(clean.map((a) => effectiveCiteAuthority(a)))
  const onlyWiki = clean.length > 0 && clean.every((a) => isWikiGuideArticle(a))
  const firmWiki = clean.filter((a) => isFirmOnlyWikiGuide(a))
  if (onlyWiki) {
    flags.push('Pathway/topic cites only wiki-guides — prefer GOV.UK / CAB / AdviceNow as primary.')
  }
  if (firmWiki.length && firmWiki.length === clean.length) {
    flags.push('Linked wiki-guides are firm-only (Lawhive/Taylor Rose) — treat as tertiary commentary.')
  }
  if (authorities.has('tertiary') && !authorities.has('primary') && !authorities.has('secondary')) {
    flags.push('Pathway currently lacks a primary or secondary official cite — prefer GOV.UK / CAB.')
  } else if (!clean.some((a) => effectiveCiteAuthority(a) === 'primary') && domainId !== 'immigration') {
    flags.push('No clean primary official cite after filtering immigration/citizenship GOV.UK noise.')
  }
  return flags
}

function findArticle(articles, preferId) {
  return (
    articles.find((a) => a.shortId === preferId || a.slug === preferId) ||
    articles.find((a) => a.id.endsWith(`__${preferId}`) || a.id.includes(preferId))
  )
}

async function buildWiki(domain, articles, { enrich = true, useLlm = false } = {}) {
  const now = new Date().toISOString()
  const pages = []
  const PATHWAYS = domain.pathways
  const ENTITIES = domain.entities
  const excludeTopics = mergedExcludeTopics(domain)
  const interactiveTools = discoverInteractiveTools(domain, articles)
  const toolPageById = new Map()
  for (const t of interactiveTools) {
    const page = buildToolPage(t, domain.label)
    toolPageById.set(t.id, page)
    pages.push(page)
  }

  const byTopic = new Map()
  for (const a of articles) {
    const topic = a.topic || 'General'
    if (!byTopic.has(topic)) byTopic.set(topic, [])
    byTopic.get(topic).push(a)
  }

  for (const [topic, list] of [...byTopic.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (excludeTopics.some((re) => re.test(topic))) continue
    if (!topicBelongsToDomain(topic, domain.id)) continue
    // Firm topic hubs (Employment Law, Family Law, …) only on owning domain
    let domainList = list.filter((a) => firmHubBelongsToDomain(a, domain.id))
    if (domainList.length === 0) continue
    // Cap gap-tier B / firm-only wiki commentary at 2 per topic page
    const primaryPool = []
    let bCount = 0
    for (const a of [...domainList].sort(
      (x, y) => (y.authorityWeight || 0) - (x.authorityWeight || 0),
    )) {
      const isB =
        isGapTierCommentary(a) || (isWikiGuideArticle(a) && isFirmOnlyWikiGuide(a))
      if (isB) {
        if (bCount >= 2) continue
        bCount += 1
      }
      primaryPool.push(a)
    }
    domainList = primaryPool
    // Skip tiny noise topics
    if (
      domainList.length < 2 &&
      !PATHWAYS.some((p) => domainList.some((a) => p.match.test(a.shortId + a.title)))
    ) {
      continue
    }
    const id = `topic-${slugify(topic)}`.slice(0, 80)
    const primary = pickPrimaryCite(domainList, domain.id, { allowWikiGuideFallback: true })
    const contradictions = detectContradictions(domainList, domain.id)
    const frameIds = [
      ...new Set(
        PATHWAYS.filter((p) =>
          domainList.some((a) => p.match.test(`${a.shortId} ${a.title} ${a.topic}`.toLowerCase())),
        ).flatMap((p) => p.frameIds),
      ),
    ]
    const top = [...domainList]
      .filter((a) => !isOffDomainOfficialNoise(a, domain.id))
      .sort((a, b) => (b.authorityWeight || 0) - (a.authorityWeight || 0))
      .slice(0, 12)
    const linkList = top.length ? top : domainList.slice(0, 12)
    const links = linkList
      .map((a) => `- [${a.title}](${a.sourceUrl || '#'}) · ${a.authority}`)
      .join('\n')
    const body = [
      `# ${topic}`,
      '',
      `> Compiled topic · ${domain.label} · not legal advice`,
      '',
      `${domainList.length} linked sources under **${topic}**.`,
      '',
      '## Sources',
      '',
      links,
    ].join('\n')

    pages.push({
      id,
      kind: 'topic',
      title: topic,
      jurisdiction: 'UK',
      frameIds,
      primaryUrl: primary?.sourceUrl || '',
      sourceIds: linkList.map((a) => a.shortId),
      sourceUrls: linkList.map((a) => a.sourceUrl).filter(Boolean),
      contradictions,
      snippet: `${domainList.length} sources on ${topic} (${domain.label}).`,
      path: `topics/${id}.md`,
      keywords: [
        ...topic.toLowerCase().split(/\W+/),
        ...linkList.slice(0, 8).flatMap((a) => (a.keywords || []).slice(0, 4)),
      ].filter((w) => w.length > 2),
      authority: primary?.authority || 'secondary',
      body,
    })
  }

  for (const p of PATHWAYS) {
    const preferred = p.preferIds
      .map((id) => findArticle(articles, id))
      .filter(
        (a) =>
          a &&
          !isOffDomainOfficialNoise(a, domain.id) &&
          !excludeFromPathwaySources(a) &&
          firmHubBelongsToDomain(a, domain.id),
      )
    const scored = articles
      .map((a) => {
        if (isOffDomainOfficialNoise(a, domain.id)) return { a, score: 0 }
        // Firm-only / gap-B wiki-guides: topics/entities only — never pathway sourceIds
        if (excludeFromPathwaySources(a)) return { a, score: 0 }
        if (!firmHubBelongsToDomain(a, domain.id)) return { a, score: 0 }
        let score = 0
        const blob = `${a.shortId} ${a.title} ${a.topic} ${a.sourceUrl || ''}`.toLowerCase()
        if (p.match.test(blob)) score += 3
        if (p.preferIds.includes(a.shortId)) score += 8
        // Authority boost only after a real pathway match — otherwise tertiary floods the list
        if (score === 0) return { a, score: 0 }
        // Strong preference for on-topic CAB/AdviceNow hubs over loose keyword hits
        if (p.id === 'domestic-abuse' && /domestic.?abuse|domestic.?violence|gender.?violence|non.?molestation/.test(blob))
          score += 12
        if (p.id === 'deposit-rent' && /tenancy.?deposit|deposit.?protection|housing\/deposits|rent.?arrears/.test(blob))
          score += 10
        if (
          domain.id === 'crime' &&
          /sentencingcouncil\.org\.uk/.test(a.sourceUrl || '') &&
          (p.id === 'sentencing-guidelines' || p.id === 'fraud-financial')
        )
          score += 10
        if (/citizensadvice\.org\.uk|advicenow\.org\.uk/.test(a.sourceUrl || '')) score += 5
        else if (/justice\.gov\.uk\/courts\/procedure-rules/.test(a.sourceUrl || '')) score += 6
        else if (/sentencingcouncil\.org\.uk/.test(a.sourceUrl || '')) score += 6
        else if (/justice\.gov\.uk|gov\.uk/.test(a.sourceUrl || '')) score += 3
        else if (effectiveCiteAuthority(a) === 'secondary') score += 2
        else if (effectiveCiteAuthority(a) === 'primary') score += 4
        else if (effectiveCiteAuthority(a) === 'tertiary') score -= 1
        // Demote official-backed wiki-guides in pathway ranking (never outrank CAB/GOV)
        if (isWikiGuideArticle(a)) score -= 1
        return { a, score }
      })
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score)
    const linked = [
      ...new Map([...preferred, ...scored.map((x) => x.a)].map((a) => [a.id, a])).values(),
    ]
      .filter(
        (a) =>
          !isOffDomainOfficialNoise(a, domain.id) &&
          !excludeFromPathwaySources(a) &&
          firmHubBelongsToDomain(a, domain.id),
      )
      .slice(0, 10)
    const contradictions = detectContradictions(linked, domain.id)
    const primary = pickPrimaryCite(linked, domain.id)
    const id = `pathway-${p.id}`

    const linkedTopicPages = pages.filter(
      (pg) =>
        pg.kind === 'topic' &&
        pg.frameIds?.some((fid) => p.frameIds.includes(fid)),
    )

    let oslawFields = {}
    let body = [
      `# ${p.title}`,
      '',
      `> Pathway · ${domain.label} · not legal advice`,
      '',
      p.summary,
      '',
      '## Linked sources',
      '',
      ...linked.map((a) => `- [${a.title}](${a.sourceUrl || '#'}) · ${a.authority}`),
    ].join('\n')

    if (enrich) {
      const pathwayTools = toolsForPathway(interactiveTools, id).map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
        detail: t.detail,
      }))
      let oslaw = buildRuleBasedOslaw(id, p, linked, linkedTopicPages, pathwayTools)
      if (useLlm && openRouterConfig().apiKey) {
        oslaw = await enrichOslawWithLlm(oslaw, p, linked)
      }
      body += '\n\n' + formatOslawMarkdown(oslaw, pathwayTools)
      oslawFields = {
        linkedTopicIds: linkedTopicPages.map((t) => t.id),
        ...oslawToJsonFields(oslaw),
      }
    }

    pages.push({
      id,
      kind: 'pathway',
      title: p.title,
      jurisdiction: 'UK',
      frameIds: p.frameIds,
      primaryUrl: primary?.sourceUrl || '',
      sourceIds: linked.map((a) => a.shortId),
      sourceUrls: linked.map((a) => a.sourceUrl).filter(Boolean),
      contradictions,
      snippet: p.summary,
      path: `pathways/${id}.md`,
      keywords: [
        ...p.title.toLowerCase().split(/\W+/),
        ...p.frameIds,
        ...linked.slice(0, 6).flatMap((a) => (a.keywords || []).slice(0, 3)),
      ].filter((w) => w.length > 2),
      authority: primary?.authority || 'secondary',
      body,
      ...oslawFields,
    })
  }

  for (const e of ENTITIES) {
    const linked = articles
      .filter((a) => e.match.test(`${a.shortId} ${a.title} ${a.path}`.toLowerCase()))
      .filter(
        (a) =>
          !isOffDomainOfficialNoise(a, domain.id) && firmHubBelongsToDomain(a, domain.id),
      )
      .slice(0, 8)
    if (linked.length === 0) continue
    const primary = pickPrimaryCite(linked, domain.id, { allowWikiGuideFallback: true })
    const id = `entity-${e.id}`
    const body = [
      `# ${e.title}`,
      '',
      `> Entity · ${domain.label} · not legal advice`,
      '',
      `Aliases: ${e.aliases.join(', ')}`,
      '',
      '## Sources',
      '',
      ...linked.map((a) => `- [${a.title}](${a.sourceUrl || '#'}) · ${a.authority}`),
    ].join('\n')
    pages.push({
      id,
      kind: 'entity',
      title: e.title,
      jurisdiction: 'UK',
      frameIds: e.frameIds,
      primaryUrl: primary?.sourceUrl || '',
      sourceIds: linked.map((a) => a.shortId),
      sourceUrls: linked.map((a) => a.sourceUrl).filter(Boolean),
      contradictions: detectContradictions(linked, domain.id),
      snippet: `${e.title} — ${linked.length} linked sources.`,
      path: `entities/${id}.md`,
      keywords: [...e.aliases.flatMap((a) => a.toLowerCase().split(/\W+/)), ...e.frameIds].filter(
        (w) => w.length > 2,
      ),
      authority: primary?.authority || 'secondary',
      body,
    })
  }

  // Index page
  pages.push({
    id: `index-${domain.id}`,
    kind: 'index',
    title: `${domain.label} wiki index`,
    jurisdiction: 'UK',
    frameIds: [...new Set(PATHWAYS.flatMap((p) => p.frameIds))],
    primaryUrl: '',
    sourceIds: [],
    sourceUrls: [],
    contradictions: [],
    snippet: `Compiled ${domain.label} wiki from Legal Knowledge catalogues.`,
    path: '_index.md',
    keywords: [domain.id, ...domain.matterTypes],
    authority: 'primary',
    body: `# ${domain.label}\n\nCompiled triage wiki. Not legal advice.\n`,
  })

  return { pages, compiledAt: now, articleCount: articles.length }
}

function writeWikiTree(wikiRoot, pages) {
  for (const p of pages) {
    if (!p.body) continue
    const file = path.join(wikiRoot, p.path)
    writePage(
      file,
      {
        kind: p.kind,
        id: p.id,
        title: p.title,
        jurisdiction: p.jurisdiction,
        frame_ids: p.frameIds,
        primary_url: p.primaryUrl,
        source_ids: p.sourceIds,
        authority: p.authority,
        contradictions: p.contradictions,
        status: 'compiled',
      },
      p.body,
    )
  }
}

function catalogueFromPages(domain, built) {
  const pages = built.pages.map(({ body, ...rest }) => rest)
  return {
    collection: domain.label,
    pattern: domain.id === 'immigration' ? 'llm-wiki' : 'llm-wiki-domain',
    trialDomain: domain.id,
    domainId: domain.id,
    wikiRoot: `wiki/domains/${domain.id}`,
    compiledAt: built.compiledAt,
    articleCount: built.articleCount,
    pageCount: pages.length,
    pages,
  }
}

function checkDrift(wikiRoot, cataloguePath) {
  if (!fs.existsSync(cataloguePath)) {
    console.error('Missing wiki JSON:', cataloguePath)
    return false
  }
  const cat = JSON.parse(fs.readFileSync(cataloguePath, 'utf8'))
  let ok = true
  for (const p of cat.pages || []) {
    if (p.kind === 'index') continue
    const file = path.join(wikiRoot, p.path)
    if (!fs.existsSync(file)) {
      console.error('Missing page file:', file)
      ok = false
    }
  }
  return ok
}

async function compileOne(domainId, checkOnly, options = {}) {
  const { enrich = true, useLlm = false } = options
  const domain = await loadDomain(domainId)
  const wikiRoot = path.join(COHERENCE_ROOT, 'wiki/domains', domain.id)
  const outJson = path.join(WIKI_JSON_DIR, `${domain.id}Wiki.json`)

  if (checkOnly) {
    const ok = checkDrift(wikiRoot, outJson)
    console.log(ok ? `OK ${domain.id}` : `DRIFT ${domain.id}`)
    return ok
  }

  const articles = loadArticlesForDomain(domain)
  console.log(`${domain.id}: ${articles.length} articles selected`)
  const built = await buildWiki(domain, articles, { enrich, useLlm })

  // Reset domain wiki tree
  if (fs.existsSync(wikiRoot)) fs.rmSync(wikiRoot, { recursive: true, force: true })
  ensureDir(wikiRoot)
  writeWikiTree(wikiRoot, built.pages)

  const rules = [
    `# ${domain.label} wiki rules`,
    '',
    '- Compiled from Legal Knowledge catalogues — not legal advice.',
    '- Prefer primary official citations in pathways.',
    '- Firm blogs (tertiary) are explanatory only.',
    `- Matter types: ${domain.matterTypes.join(', ')}`,
    '',
  ].join('\n')
  fs.writeFileSync(path.join(wikiRoot, 'WIKI.md'), rules)
  fs.writeFileSync(
    path.join(wikiRoot, '_manifest.json'),
    JSON.stringify(
      {
        domainId: domain.id,
        compiledAt: built.compiledAt,
        articleCount: built.articleCount,
        pageCount: built.pages.length,
      },
      null,
      2,
    ),
  )
  const changelog = path.join(wikiRoot, 'CHANGELOG.md')
  const enrichNote = enrich ? (useLlm ? ' + OSLAW LLM enrich' : ' + OSLAW rules enrich') : ''
  const line = `- ${built.compiledAt}: compile ${built.pages.length} pages from ${built.articleCount} articles${enrichNote}\n`
  fs.writeFileSync(changelog, `# Changelog\n\n${line}`)

  ensureDir(WIKI_JSON_DIR)
  const catalogue = catalogueFromPages(domain, built)
  fs.writeFileSync(outJson, JSON.stringify(catalogue, null, 2))
  console.log(`Wrote ${catalogue.pageCount} pages → wikis/${domain.id}Wiki.json`)

  // Immigration back-compat paths used by existing tests
  if (domain.id === 'immigration') {
    const legacyWiki = path.join(COHERENCE_ROOT, 'wiki/immigration')
    const legacyJson = path.join(COHERENCE_ROOT, 'src/data/immigrationWiki.json')
    if (fs.existsSync(legacyWiki)) fs.rmSync(legacyWiki, { recursive: true, force: true })
    fs.cpSync(wikiRoot, legacyWiki, { recursive: true })
    fs.writeFileSync(legacyJson, JSON.stringify(catalogue, null, 2))
    console.log('Also wrote legacy wiki/immigration + immigrationWiki.json')
  }
  return true
}

async function main() {
  const { checkOnly, all, domainId, enrich, useLlm } = parseArgs(process.argv.slice(2))
  let ids = DOMAIN_IDS
  if (!all) {
    if (!domainId) {
      console.error('Usage: --all | --domain <id> [--check] [--no-enrich] [--llm]')
      console.error('Domains:', DOMAIN_IDS.join(', '))
      process.exit(1)
    }
    if (!DOMAIN_IDS.includes(domainId)) {
      console.error('Unknown domain:', domainId)
      process.exit(1)
    }
    ids = [domainId]
  }

  if (useLlm && !openRouterConfig().apiKey) {
    console.warn('WARN --llm requested but OPENROUTER_API_KEY not set; using rules-only OSLAW enrich')
  }

  let ok = true
  for (const id of ids) {
    const r = await compileOne(id, checkOnly, { enrich, useLlm })
    if (!r) ok = false
  }
  process.exit(ok ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
