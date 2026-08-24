#!/usr/bin/env node
/**
 * Last-N-days LAUK coverage audit — offline only (NO Exa).
 * Reports empty rate + topic-area clusters that would need Exa fill.
 *
 * Usage:
 *   node --experimental-strip-types scripts/audit-laukh-coverage.mjs [--days 90]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')

const daysArg = process.argv.find((a) => a.startsWith('--days='))
const DAYS = daysArg ? Number(daysArg.slice(7)) : Number(process.argv[process.argv.indexOf('--days') + 1]) || 90
const FROM_CACHE = process.argv.includes('--from-cache')
const cachePath = path.join(META_AB, `laukh_audit_posts_${DAYS}d.json`)

const { classifyUkTaxonomy } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/ukTaxonomy.ts')).href
)
const { isAllowedAuthorityUrl, authorityTierForUrl, authorityScore } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityAllowlist.ts')).href
)
const { evaluateSeedPage } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityMatch.ts')).href
)
const { firmPagePassesTopicGate } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityTopicGate.ts')).href
)
const { prepareAuthorityRetrievalText } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityQueryRewrite.ts')).href
)
const { authorityTopicKey } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityTopicKey.ts')).href
)

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/authoritySeed.json'), 'utf8'))
const firmIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityFirmIndex.json'), 'utf8'),
)
const exaIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityExaIndex.json'), 'utf8'),
)

/** Human topic areas for gap reporting (broader than topicKey). */
const AREA_RULES = [
  { area: 'employment / workplace', re: /\b(employer|employ(?:er|ee|ment)?|sacked|dismiss(?:al|ed)?|redundant|redundancy|holiday pay|sick (?:leave|note)|acas|workplace|wages|overtime|constructive|tribunal|zero.?hours|minimum wage|working time)\b/i },
  { area: 'housing / landlord-tenant', re: /\b(landlord|tenant|tenancy|section\s*21|section\s*8|deposit|evict|leasehold|rent arrears|disrepair|mould|housing|supported accom)\b/i },
  { area: 'neighbour / boundary / trees', re: /\b(neighbour|neighbor|boundary|hedge|tree|fence|right of way|easement)\b/i },
  { area: 'family / children / divorce', re: /\b(divorce|child arrangements|custody|parental|contact order|spouse|marriage|tolata|ancillary|financial remedy|grandparents|family court|child abroad|child overseas)\b/i },
  { area: 'crime / police / harassment', re: /\b(police|assault(?:ed)?|harassment|stalk(?:ing|ed)?|threat(?:en(?:ed|ing)|s)?|arrest|charged|cps|dbs|conviction|report a crime|neglect of duty|restraining order|bail conditions|crown court)\b/i },
  { area: 'consumer / goods / traders', re: /\b(refund|faulty|trader|warranty|roofer|builder|driveway|dealership|consumer rights|cancelled|deposit back|solicitor negligence|ebay|vinted|amazon|solar panel|installer)\b/i },
  { area: 'motoring / parking / RTA', re: /\b(parking|pcn|penalty (?:fare|notice)|speeding|points|licence|driving|hit a|road traffic|mot\b|exceptional hardship|dvla|vehicle keeper)\b/i },
  { area: 'debt / bailiffs / finance', re: /\b(debt|bailiff|iva|ccj|enforcement|loan|mortgage|credit card|section 75|bank)\b/i },
  { area: 'immigration / visas', re: /\b(visa|home office|ilr|immigration|asylum|leave to remain|sponsor|one in one out)\b/i },
  { area: 'wills / probate / inheritance', re: /\b(will\b|probate|inherit|estate|executor|intestat)\b/i },
  { area: 'education / students', re: /\b(school|university|student|college|ofsted|exclusion|sixth.?form)\b/i },
  { area: 'data / identity / privacy', re: /\b(gdpr|ico|identity|data protection|personal data|nhs records|privacy|nanny cam|cctv|covert|recording)\b/i },
  { area: 'insurance', re: /\b(insurance|insurer|policy cancelled|claim denied|underinsurance)\b/i },
  { area: 'benefits / council tax / UC', re: /\b(universal credit|council tax|pip assessment|benefit|dwp)\b/i },
  { area: 'business / companies', re: /\b(company|director|shareholder|ltd|partnership|fca|fintech)\b/i },
  { area: 'medical / clinical / NHS', re: /\b(nhs|hospital|doctor|gp\b|dentist|medical|clinical negligence|medication|surgery|midwife)\b/i },
  { area: 'conveyancing / property sale', re: /\b(conveyanc|exchange of contracts|completion|buyer|seller|surveyor|house sale|property purchase)\b/i },
  { area: 'pets / animals', re: /\b(dog|cat|pet|animal|vet|bite|rspca|wildlife|seagull)\b/i },
  { area: 'IP / copyright', re: /\b(copyright|trademark|patent|intellectual property|brand)\b/i },
  { area: 'travel / flights / holidays', re: /\b(flight|airline|airport|luggage|heathrow|package holiday|airbnb|hotel|caa\b)\b/i },
  { area: 'criminal procedure / courts', re: /\b(bail conditions?|court summons|crown court|magistrates|suspended sentence|police caution|\bnfa\b|citizens.? arrest|plea)\b/i },
  { area: 'scotland / NI / wales', re: /\b(scotland|scottish|northern ireland|\bn\.?i\.?\b|wales|welsh)\b/i },
  { area: 'leasehold / service charge', re: /\b(leasehold|service charge|ground rent|freeholder|leaseholder)\b/i },
  { area: 'solicitor / SRA / Legal Ombudsman', re: /\b(legal ombudsman|\bsra\b|solicitor negligence|complain .{0,20}solicitor)\b/i },
  { area: 'energy / broadband', re: /\b(ofgem|ofcom|energy bill|broadband|energy supplier|smart meter|energy ombudsman)\b/i },
]

function areaFor(text) {
  for (const { area, re } of AREA_RULES) {
    if (re.test(text)) return area
  }
  return 'other / unclassified'
}

function suggestMatter(text, taxMatter) {
  if (taxMatter && taxMatter !== 'unknown') return taxMatter
  const t = text.toLowerCase()
  if (/\b(landlord|tenant|tenancy|evict|section\s*21|leasehold|deposit)\b/.test(t)) return 'housing'
  if (/\b(employer|sacked|dismissed|holiday\s+pay|acas|redundan)\b/.test(t)) return 'employment'
  if (/\b(divorce|child\s+arrangements|probate|inherit)\b/.test(t)) return 'family'
  if (/\b(police|fraud|stalk|threat|assault)\b/.test(t)) return 'crime'
  if (/\b(faulty|refund|trader|warranty|consumer|roofer|builder)\b/.test(t)) return 'consumer'
  if (/\b(debt|bailiff|iva)\b/.test(t)) return 'debt'
  return 'other'
}

function retrieve(text, taxMatter) {
  const prep = prepareAuthorityRetrievalText({ original: text || '' })
  const t = prep.retrievalText.toLowerCase()
  const gateMatter = suggestMatter(t, taxMatter)
  const hits = []
  for (const page of [...seed.pages, ...(exaIndex.pages || [])]) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    hits.push({ id: page.id, score: authorityScore(page.url, 0) + ev.matchPts })
  }
  for (const page of firmIndex.pages) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    if (!firmPagePassesTopicGate(page, gateMatter)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    if (!ev.matched.some((m) => String(m).includes(' ')) || ev.matchPts < 24) continue
    hits.push({ id: page.id, score: authorityScore(page.url, 0) + ev.matchPts })
  }
  return { hits: hits.sort((a, b) => b.score - a.score).slice(0, 5), prep }
}

function usable(post) {
  if (post.is_self === false) return false
  const body = (post.selftext || '').trim()
  if (!body || body === '[removed]' || body === '[deleted]') return false
  if ((post.title || '').length < 8) return false
  return true
}

async function fetchPage(before, attempt = 0) {
  const q = new URLSearchParams({
    subreddit: 'LegalAdviceUK',
    limit: '100',
    sort: 'desc',
    sort_type: 'created_utc',
  })
  if (before) q.set('before', String(before))
  const res = await fetch(`https://arctic-shift.photon-reddit.com/api/posts/search?${q}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'LegalShaman-RD/1.0' },
  })
  if ((res.status === 429 || res.status === 422 || res.status >= 500) && attempt < 8) {
    const wait = Math.min(60_000, 1500 * 2 ** attempt)
    process.stderr.write(`\n  arctic ${res.status}, backoff ${wait}ms…`)
    await new Promise((r) => setTimeout(r, wait))
    return fetchPage(before, attempt + 1)
  }
  if (!res.ok) throw new Error(`arctic ${res.status}`)
  const data = await res.json()
  return Array.isArray(data) ? data : data.data || []
}

const cutoff = Math.floor(Date.now() / 1000) - DAYS * 86400
console.error(
  `Auditing last ${DAYS} days (cutoff ${new Date(cutoff * 1000).toISOString()}) — NO Exa` +
    (FROM_CACHE ? ' [from cache]' : ''),
)

const posts = []
if (FROM_CACHE && fs.existsSync(cachePath)) {
  const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
  for (const p of cached) posts.push(p)
  console.error(`Loaded ${posts.length} cached posts from ${cachePath}`)
} else {
let before
let pages = 0
while (pages < 200) {
  const batch = await fetchPage(before)
  pages += 1
  if (!batch.length) break
  let pastCutoff = false
  for (const p of batch) {
    if ((p.created_utc || 0) < cutoff) {
      pastCutoff = true
      continue
    }
    if (!usable(p)) continue
    posts.push(p)
  }
  before = batch[batch.length - 1]?.created_utc
  process.stderr.write(`\r  fetched pages=${pages} usable=${posts.length}   `)
  if (pastCutoff || !before || before < cutoff) break
  await new Promise((r) => setTimeout(r, 400))
}
process.stderr.write('\n')

// Cache posts for fast re-measure after fills
fs.writeFileSync(
  cachePath,
  JSON.stringify(
    posts.map((p) => ({
      id: p.id,
      title: p.title,
      selftext: p.selftext,
      link_flair_text: p.link_flair_text,
      created_utc: p.created_utc,
    })),
    null,
    0,
  ),
)
process.stderr.write(`Cached ${posts.length} posts → ${cachePath}\n`)
}
let withHits = 0
const empties = []
const areaCounts = new Map()
const topicKeyCounts = new Map()

for (let i = 0; i < posts.length; i++) {
  const p = posts[i]
  const text = `${p.title || ''}\n\n${p.selftext || ''}`
  const tax = classifyUkTaxonomy(text)
  const { hits } = retrieve(text, tax?.matterType || 'unknown')
  if (hits.length) {
    withHits += 1
  } else {
    const area = areaFor(text)
    const topicKey = authorityTopicKey(`${p.title} ${text}`)
    empties.push({
      id: p.id,
      title: (p.title || '').slice(0, 120),
      flair: p.link_flair_text || '',
      area,
      topicKey,
      created_utc: p.created_utc,
      url: `https://www.rareddit.com/r/LegalAdviceUK/comments/${p.id}/`,
    })
    areaCounts.set(area, (areaCounts.get(area) || 0) + 1)
    topicKeyCounts.set(topicKey, (topicKeyCounts.get(topicKey) || 0) + 1)
  }
  if (i % 50 === 0) process.stderr.write(`\r  matched ${i + 1}/${posts.length}   `)
}
process.stderr.write('\n')

const uniqueTopics = topicKeyCounts.size
const areasSorted = [...areaCounts.entries()].sort((a, b) => b[1] - a[1])
const topicsSorted = [...topicKeyCounts.entries()].sort((a, b) => b[1] - a[1])

// Example titles per area (up to 3)
const examplesByArea = {}
for (const e of empties) {
  if (!examplesByArea[e.area]) examplesByArea[e.area] = []
  if (examplesByArea[e.area].length < 3) examplesByArea[e.area].push(e.title)
}

const summary = {
  at: new Date().toISOString(),
  days: DAYS,
  cutoffISO: new Date(cutoff * 1000).toISOString(),
  note: 'Offline only — Exa was NOT called. Counts are gaps that WOULD need Exa.',
  library: {
    seedPages: seed.pages.length,
    firmPages: firmIndex.pages.length,
    exaCachePages: (exaIndex.pages || []).length,
    exaTopicsAlready: Object.keys(exaIndex.topics || {}).length,
  },
  postsUsable: posts.length,
  withAuthorityHits: withHits,
  emptyNeedingExa: empties.length,
  offlineHitRate: posts.length ? Number((withHits / posts.length).toFixed(3)) : null,
  /** topicKeys that would trigger an Exa call (1 call per unique key today) */
  uniqueTopicKeysNeedingExa: uniqueTopics,
  estimatedExaCallsIfRun: uniqueTopics,
  gapsByTopicArea: Object.fromEntries(areasSorted),
  topTopicKeys: topicsSorted.slice(0, 40).map(([k, n]) => ({ topicKey: k, emptyPosts: n })),
  exampleTitlesByArea: examplesByArea,
  emptySample: empties.slice(0, 25),
}

const stamp = new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)
const outJson = path.join(META_AB, `${stamp}_laukh-coverage-audit-${DAYS}d.json`)
const outMd = path.join(META_AB, `${stamp}_laukh-coverage-audit-${DAYS}d.md`)
const stableJson = path.join(META_AB, `20260821_laukh-coverage-audit-${DAYS}d.json`)
const stableMd = path.join(META_AB, `20260821_laukh-coverage-audit-${DAYS}d.md`)

const md = `# LAUK last-${DAYS}-days coverage audit (offline — no Exa)

Generated: ${summary.at}  
Cutoff: ${summary.cutoffISO}

## Library strength

| Signal | Value |
|--------|-------|
| Usable posts (self-text) | **${summary.postsUsable}** |
| Offline hits (seeds + firm + existing Exa cache) | **${withHits}** (${Math.round((summary.offlineHitRate || 0) * 100)}%) |
| Still empty — would need Exa | **${empties.length}** |
| Unique topicKeys → estimated Exa calls | **${uniqueTopics}** |

Existing cache: ${summary.library.seedPages} seeds · ${summary.library.exaCachePages} Exa-learned pages · ${summary.library.exaTopicsAlready} topics already indexed.

## Topic areas that would need Exa crawls

${areasSorted.map(([a, n]) => `- **${a}**: ${n} empty posts`).join('\n')}

### Example empty titles by area
${areasSorted
  .map(([a]) => {
    const ex = examplesByArea[a] || []
    return `#### ${a}\n${ex.map((t) => `- ${t}`).join('\n')}`
  })
  .join('\n\n')}

## Top topicKeys (would each cost 1 Exa search today)

${topicsSorted
  .slice(0, 30)
  .map(([k, n]) => `- \`${k}\` × ${n}`)
  .join('\n')}

## Note
No Exa credits were spent. Re-run fill only if you choose:
\`node --experimental-strip-types scripts/exa-fallback-empties.mjs <fixture>\`
`

fs.writeFileSync(outJson, JSON.stringify(summary, null, 2))
fs.writeFileSync(stableJson, JSON.stringify(summary, null, 2))
fs.writeFileSync(outMd, md)
fs.writeFileSync(stableMd, md)

console.log(JSON.stringify({
  days: DAYS,
  postsUsable: summary.postsUsable,
  withHits,
  emptyNeedingExa: empties.length,
  offlineHitRate: summary.offlineHitRate,
  uniqueTopicKeysNeedingExa: uniqueTopics,
  estimatedExaCallsIfRun: uniqueTopics,
  gapsByTopicArea: Object.fromEntries(areasSorted),
  report: stableMd,
}, null, 2))
