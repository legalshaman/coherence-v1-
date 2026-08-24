#!/usr/bin/env node
/**
 * Fetch newest r/LegalAdviceUK self-posts via arctic-shift (no Reddit.com).
 * Excludes IDs already in prior fixtures so batches stay fresh.
 *
 * Usage:
 *   node scripts/fetch-laukh-arctic.mjs [out.json] [--n 40]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')

const nArg = process.argv.find((a) => a.startsWith('--n='))
const N = nArg ? Number(nArg.slice(4)) : Number(process.argv[process.argv.indexOf('--n') + 1]) || 40
const outPath =
  process.argv.find((a) => a.endsWith('.json') && !a.startsWith('--')) ||
  path.join(META_AB, 'laukh_live_arctic_new.json')

const PRIOR = [
  path.join(META_AB, 'laukh_live_arctic.json'),
  path.join(META_AB, 'laukh_live_arctic_fresh.json'),
  path.join(META_AB, 'laukh_live_arctic_20260820-215418.json'),
  path.join(META_AB, 'laukh_live_arctic_new.json'),
  path.join(META_AB, 'laukh_live_arctic_2026-08-21T1007.json'),
]

// Also exclude any stamped arctic fixtures
for (const name of fs.readdirSync(META_AB)) {
  if (/^laukh_live_arctic_.*\.json$/.test(name) && !PRIOR.includes(path.join(META_AB, name))) {
    PRIOR.push(path.join(META_AB, name))
  }
}

const seen = new Set()
for (const p of PRIOR) {
  if (!fs.existsSync(p)) continue
  for (const row of JSON.parse(fs.readFileSync(p, 'utf8'))) {
    if (row.id) seen.add(row.id)
  }
}

function slugTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 80)
}

function toFixture(post) {
  const id = post.id
  const title = (post.title || '').trim()
  const selftext = (post.selftext || '').trim()
  const flair = post.link_flair_text || ''
  const slug = slugTitle(title)
  return {
    id,
    title,
    url: `https://www.rareddit.com/r/LegalAdviceUK/comments/${id}/${slug}/`,
    reddit_url: `https://www.reddit.com/r/LegalAdviceUK/comments/${id}/${slug}/`,
    query: selftext ? `${title}\n\n${selftext}` : title,
    flair,
    created_utc: post.created_utc,
    source: 'arctic-shift',
  }
}

async function fetchPage(before) {
  const q = new URLSearchParams({
    subreddit: 'LegalAdviceUK',
    limit: '100',
    sort: 'desc',
    sort_type: 'created_utc',
  })
  if (before) q.set('before', String(before))
  const url = `https://arctic-shift.photon-reddit.com/api/posts/search?${q}`
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'LegalShaman-R&D/1.0' },
  })
  if (!res.ok) throw new Error(`arctic-shift ${res.status} ${res.statusText}`)
  const data = await res.json()
  return Array.isArray(data) ? data : data.data || data.posts || []
}

const collected = []
let before = undefined
let pages = 0
while (collected.length < N && pages < 8) {
  const batch = await fetchPage(before)
  pages += 1
  if (!batch.length) break
  for (const post of batch) {
    if (!post?.id) continue
    if (seen.has(post.id)) continue
    // self-posts only, skip removed/deleted shells
    if (post.is_self === false) continue
    const body = (post.selftext || '').trim()
    if (!body || body === '[removed]' || body === '[deleted]') continue
    if ((post.title || '').length < 8) continue
    collected.push(toFixture(post))
    seen.add(post.id)
    if (collected.length >= N) break
  }
  const last = batch[batch.length - 1]
  before = last?.created_utc
  if (!before) break
}

fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(collected, null, 2) + '\n')
const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
const stamped = path.join(META_AB, `laukh_live_arctic_${stamp}.json`)
fs.writeFileSync(stamped, JSON.stringify(collected, null, 2) + '\n')

console.log(
  JSON.stringify(
    {
      n: collected.length,
      out: outPath,
      stamped,
      newest: collected[0]?.id,
      oldest: collected[collected.length - 1]?.id,
      sampleTitles: collected.slice(0, 5).map((c) => c.title),
    },
    null,
    2,
  ),
)
