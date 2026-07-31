#!/usr/bin/env node
/**
 * Index UK Visas & Immigration markdown into a JSON catalogue for Phase 1 trial.
 * Source: LS R&D/05 Legal Knowledge/UK Visas and Immigration
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../../LS R&D/05 Legal Knowledge/UK Visas and Immigration')
const OUT = path.resolve(__dirname, '../src/data/immigrationKnowledge.json')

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
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('00 ') || name === 'README.md') continue
    const full = path.join(dir, name)
    const st = fs.statSync(full)
    if (st.isDirectory()) walk(full, acc)
    else if (name.endsWith('.md')) acc.push(full)
  }
  return acc
}

const files = walk(ROOT)
const articles = []

for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8')
  const { meta, body } = parseFrontmatter(raw)
  const rel = path.relative(ROOT, file)
  const topic = rel.split(path.sep)[0] || 'General'
  const title =
    meta.title ||
    body.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
    path.basename(file, '.md').replace(/-/g, ' ')
  const description = meta.description || ''
  const sourceUrl = meta.source_url || (meta.base_path ? `https://www.gov.uk${meta.base_path}` : '')
  const slug = path.basename(file, '.md')
  const keywords = [
    ...slug.split('-'),
    ...title.toLowerCase().split(/\W+/),
    ...topic.toLowerCase().split(/\W+/),
  ].filter((w) => w.length > 2)

  articles.push({
    id: slug,
    title,
    topic,
    description,
    sourceUrl,
    path: rel.replace(/\\/g, '/'),
    keywords: Array.from(new Set(keywords)).slice(0, 24),
  })
}

articles.sort((a, b) => a.topic.localeCompare(b.topic) || a.title.localeCompare(b.title))

const catalogue = {
  collection: 'UK Visas and Immigration',
  jurisdiction: 'UK',
  trialDomain: 'immigration',
  sourceRoot: 'LS R&D/05 Legal Knowledge/UK Visas and Immigration',
  generatedAt: new Date().toISOString(),
  articleCount: articles.length,
  articles,
}

fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(catalogue, null, 2))
console.log(`Wrote ${articles.length} articles → ${OUT}`)
