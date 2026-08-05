#!/usr/bin/env node
/**
 * Index all (or one) Legal Knowledge collections into JSON catalogues.
 *
 * Usage:
 *   node scripts/index-knowledge.mjs --all
 *   node scripts/index-knowledge.mjs --collection citizens-advice
 *   node scripts/index-knowledge.mjs --all --recompile-wiki
 *   node scripts/index-knowledge.mjs --all --recompile-wiki --llm
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { COLLECTIONS, collectionRoot, getCollection } from './lib/collections.mjs'
import {
  COHERENCE_ROOT,
  articleFromFile,
  walkMarkdown,
} from './lib/knowledge-fs.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = path.join(COHERENCE_ROOT, 'src/data/catalogues')

function parseArgs(argv) {
  const all = argv.includes('--all')
  const recompileWiki = argv.includes('--recompile-wiki')
  const useLlm = argv.includes('--llm')
  const idx = argv.indexOf('--collection')
  const collectionId = idx >= 0 ? argv[idx + 1] : ''
  return { all, collectionId, recompileWiki, useLlm }
}

function indexCollection(collection) {
  const root = collectionRoot(collection)
  if (!fs.existsSync(root)) {
    console.warn(`SKIP missing folder: ${root}`)
    return null
  }
  const files = walkMarkdown(root)
  const articles = []
  for (const file of files) {
    try {
      const article = articleFromFile(file, root, collection)
      if (article) articles.push(article)
    } catch (err) {
      console.warn(`WARN ${file}: ${err.message}`)
    }
  }
  articles.sort(
    (a, b) => a.topic.localeCompare(b.topic) || a.title.localeCompare(b.title),
  )

  const catalogue = {
    collectionId: collection.id,
    collection: collection.label,
    authority: collection.authority,
    bulk: Boolean(collection.bulk),
    jurisdiction: 'UK',
    sourceRoot: `LS R&D/05 Legal Knowledge/${collection.folder}`,
    generatedAt: new Date().toISOString(),
    articleCount: articles.length,
    articles,
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const out = path.join(OUT_DIR, `${collection.id}.json`)
  fs.writeFileSync(out, JSON.stringify(catalogue, null, 2))
  console.log(
    `Wrote ${articles.length} articles → catalogues/${collection.id}.json` +
      (collection.bulk ? ' (bulk)' : ''),
  )
  return {
    id: collection.id,
    label: collection.label,
    authority: collection.authority,
    bulk: Boolean(collection.bulk),
    articleCount: articles.length,
    path: `src/data/catalogues/${collection.id}.json`,
  }
}

function main() {
  const { all, collectionId, recompileWiki, useLlm } = parseArgs(process.argv.slice(2))
  let targets = COLLECTIONS
  if (!all) {
    if (!collectionId) {
      console.error('Usage: --all | --collection <id>')
      console.error('Ids:', COLLECTIONS.map((c) => c.id).join(', '))
      process.exit(1)
    }
    const c = getCollection(collectionId)
    if (!c) {
      console.error('Unknown collection:', collectionId)
      process.exit(1)
    }
    targets = [c]
  }

  const entries = []
  for (const c of targets) {
    const row = indexCollection(c)
    if (row) entries.push(row)
  }

  // Single-collection runs merge into the existing manifest instead of wiping it.
  let manifestEntries = entries
  if (!all) {
    const manifestPath = path.join(OUT_DIR, '_manifest.json')
    const prev = fs.existsSync(manifestPath)
      ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      : { collections: [] }
    const byId = new Map((prev.collections || []).map((e) => [e.id, e]))
    for (const e of entries) byId.set(e.id, e)
    // Preserve registry order when possible
    manifestEntries = COLLECTIONS.map((c) => byId.get(c.id)).filter(Boolean)
    for (const e of byId.values()) {
      if (!manifestEntries.find((x) => x.id === e.id)) manifestEntries.push(e)
    }
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    collectionCount: manifestEntries.length,
    articleCount: manifestEntries.reduce((n, e) => n + e.articleCount, 0),
    collections: manifestEntries,
  }
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(path.join(OUT_DIR, '_manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(
    `Manifest: ${manifest.collectionCount} collections / ${manifest.articleCount} articles`,
  )

  // Back-compat: keep immigrationKnowledge.json for Phase 1 fixtures
  const visas = entries.find((e) => e.id === 'uk-visas-immigration')
  if (visas) {
    const cat = JSON.parse(
      fs.readFileSync(path.join(OUT_DIR, 'uk-visas-immigration.json'), 'utf8'),
    )
    const legacy = {
      collection: 'UK Visas and Immigration',
      jurisdiction: 'UK',
      trialDomain: 'immigration',
      sourceRoot: cat.sourceRoot,
      generatedAt: cat.generatedAt,
      articleCount: cat.articleCount,
      articles: cat.articles.map((a) => ({
        id: a.slug,
        title: a.title,
        topic: a.topic,
        description: a.description,
        sourceUrl: a.sourceUrl,
        path: a.path,
        keywords: a.keywords,
      })),
    }
    const legacyOut = path.join(COHERENCE_ROOT, 'src/data/immigrationKnowledge.json')
    fs.writeFileSync(legacyOut, JSON.stringify(legacy, null, 2))
    console.log(`Also wrote legacy immigrationKnowledge.json (${legacy.articleCount})`)
  }

  if (recompileWiki) {
    const args = ['scripts/maintain-wiki.mjs', '--skip-index']
    if (useLlm) args.push('--llm')
    console.log('\nRecompiling wikis after catalogue update…')
    const r = spawnSync('node', args, { cwd: COHERENCE_ROOT, stdio: 'inherit' })
    if (r.status !== 0) process.exit(r.status ?? 1)
  }
}

main()
