#!/usr/bin/env node
/**
 * Build compact law-firm blog index from catalogues (tertiary commentary).
 * Usage: node scripts/build-firm-authority-index.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CAT_DIR = path.join(ROOT, 'src/data/catalogues')

const STOP = new Set(
  `and or the a an of to for in on with by your our their from this that are is was be as at it we you they into about how what when where who which can may will not legal law solicitors solicitor taylor rose lawhive england wales scotland uk guide tips advice post posts blog definition potential matters experience types our with knowledge hub keynotes insight insights article`.split(
    /\s+/,
  ),
)

function cleanKeywords(raw, title) {
  const titleClean = (title || '')
    .toLowerCase()
    .replace(/\|.*$/, '')
    .replace(/[^a-z0-9\s\-']/g, ' ')
  const titleWords = titleClean.split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w))
  const phrases = []
  for (let i = 0; i < titleWords.length - 1; i++) {
    phrases.push(`${titleWords[i]} ${titleWords[i + 1]}`)
  }
  if (titleWords.length >= 3) {
    phrases.push(`${titleWords[0]} ${titleWords[1]} ${titleWords[2]}`)
  }
  const kws = []
  for (const k of raw || []) {
    const t = String(k).toLowerCase().trim()
    if (t.length < 4 || STOP.has(t) || /^\d+$/.test(t)) continue
    if (t.split(/\s+/).length === 1 && t.length < 5) continue
    kws.push(t)
  }
  return [...new Set([...phrases, ...titleWords.filter((w) => w.length >= 5), ...kws])].slice(0, 16)
}

/** Core catalogues + Exa SEO firm scrapes (sitemap metadata). */
const firms = [
  {
    id: 'taylor-rose',
    name: 'Taylor Rose',
    path: path.join(CAT_DIR, 'taylor-rose.json'),
    domain: 'taylor-rose.co.uk',
  },
  {
    id: 'lawhive',
    name: 'Lawhive',
    path: path.join(CAT_DIR, 'lawhive.json'),
    domain: 'lawhive.co.uk',
  },
  {
    id: 'harper-james',
    name: 'Harper James',
    path: path.join(CAT_DIR, 'harper-james.json'),
    domain: 'harperjames.co.uk',
  },
  {
    id: 'howell-jones',
    name: 'Howell Jones',
    path: path.join(CAT_DIR, 'howell-jones.json'),
    domain: 'howell-jones.com',
  },
  {
    id: 'levi-solicitors',
    name: 'Levi Solicitors',
    path: path.join(CAT_DIR, 'levi-solicitors.json'),
    domain: 'levisolicitors.co.uk',
  },
  {
    id: 'anthony-gold',
    name: 'Anthony Gold',
    path: path.join(CAT_DIR, 'anthony-gold.json'),
    domain: 'anthonygold.co.uk',
  },
  {
    id: 'attwaters',
    name: 'Attwaters',
    path: path.join(CAT_DIR, 'attwaters.json'),
    domain: 'attwaters.co.uk',
  },
  {
    id: 'blythe-liggins',
    name: 'Blythe Liggins',
    path: path.join(CAT_DIR, 'blythe-liggins.json'),
    domain: 'blytheliggins.co.uk',
  },
  {
    id: 'drn-law',
    name: 'DRN Law',
    path: path.join(CAT_DIR, 'drn-law.json'),
    domain: 'drnlaw.co.uk',
  },
  {
    id: 'ellisons',
    name: 'Ellisons',
    path: path.join(CAT_DIR, 'ellisons.json'),
    domain: 'ellisons.com',
  },
  {
    id: 'healys',
    name: 'Healys',
    path: path.join(CAT_DIR, 'healys.json'),
    domain: 'healys.com',
  },
  {
    id: 'jcp-solicitors',
    name: 'JCP Solicitors',
    path: path.join(CAT_DIR, 'jcp-solicitors.json'),
    domain: 'jcpsolicitors.co.uk',
  },
  {
    id: 'kenton-solicitors',
    name: 'Kenton Solicitors',
    path: path.join(CAT_DIR, 'kenton-solicitors.json'),
    domain: 'kentonsolicitors.co.uk',
  },
  {
    id: 'keystone-law',
    name: 'Keystone Law',
    path: path.join(CAT_DIR, 'keystone-law.json'),
    domain: 'keystonelaw.com',
  },
  {
    id: 'lyons-davidson',
    name: 'Lyons Davidson',
    path: path.join(CAT_DIR, 'lyons-davidson.json'),
    domain: 'lyonsdavidson.co.uk',
  },
]

const exaSeedPath = path.join(ROOT, 'src/data/authorityFirmSeedsExa.json')

const pages = []
const firmNames = []
for (const firm of firms) {
  if (!fs.existsSync(firm.path)) {
    console.warn('missing', firm.path)
    continue
  }
  const cat = JSON.parse(fs.readFileSync(firm.path, 'utf8'))
  firmNames.push(firm.name)
  let n = 0
  for (const a of cat.articles || []) {
    const url = a.sourceUrl || ''
    if (!url.includes(firm.domain)) continue
    const keywords = cleanKeywords(a.keywords, a.title || '')
    if (keywords.length < 2) continue
    const requireAny = keywords.filter((k) => k.includes(' ') || k.length >= 6).slice(0, 5)
    pages.push({
      id: a.id,
      title: a.title,
      url,
      domain: firm.domain,
      firm: firm.name,
      firmId: firm.id,
      tier: 'firm',
      topic: a.topic || '',
      keywords,
      requireAny: requireAny.length ? requireAny : keywords.slice(0, 3),
    })
    n++
  }
  console.log(`${firm.name}: ${n} pages`)
}

// Merge Exa bootstrap pages only when URL not already covered by a catalogue
const covered = new Set(pages.map((p) => p.url.replace(/\/$/, '')))
if (fs.existsSync(exaSeedPath)) {
  const exa = JSON.parse(fs.readFileSync(exaSeedPath, 'utf8'))
  let added = 0
  for (const a of exa.pages || []) {
    const key = (a.url || '').replace(/\/$/, '')
    if (!key || covered.has(key)) continue
    pages.push({
      id: a.id,
      title: a.title,
      url: a.url,
      domain: a.domain,
      firm: a.firm,
      firmId: a.firmId || a.domain,
      tier: 'firm',
      topic: a.topic || '',
      keywords: a.keywords || [],
      requireAny: a.requireAny || (a.keywords || []).slice(0, 3),
      source: a.source || 'exa',
    })
    covered.add(key)
    added++
  }
  const bootstrapFirms = Object.values(exa.domains || {})
  for (const name of bootstrapFirms) {
    if (!firmNames.includes(name)) firmNames.push(name)
  }
  console.log(`Merged ${added} Exa bootstrap pages (gaps / blocked sitemaps)`)
}

const seen = new Set()
const uniq = []
for (const p of pages) {
  const key = p.url.replace(/\/$/, '')
  if (seen.has(key)) continue
  seen.add(key)
  uniq.push(p)
}

const outPath = path.join(ROOT, 'src/data/authorityFirmIndex.json')
const out = {
  meta: {
    note: 'UK law-firm / legal-platform blog index for tertiary commentary cites. Always rank below GOV.UK / Citizens Advice / ACAS. Not primary law. Not an endorsement.',
    generatedAt: new Date().toISOString(),
    firms: firmNames,
    pageCount: uniq.length,
  },
  pages: uniq,
}
fs.writeFileSync(outPath, JSON.stringify(out) + '\n')
console.log(`Wrote ${uniq.length} firm pages → ${outPath}`)
