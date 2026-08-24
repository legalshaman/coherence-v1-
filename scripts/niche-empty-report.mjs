#!/usr/bin/env node
/**
 * List remaining offline empties (from 90d cache) and bucket into niches.
 * Early-exits retrieve once any hit is found (faster than full audit ranking).
 *
 *   node --experimental-strip-types scripts/niche-empty-report.mjs [--days 90]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const META_AB = path.resolve(ROOT, '../LS R&D/_Meta/ab-runs')
const DAYS = Number(process.argv.find((a) => a.startsWith('--days='))?.slice(7)) || 90
const cachePath = path.join(META_AB, `laukh_audit_posts_${DAYS}d.json`)

const { classifyUkTaxonomy } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/ukTaxonomy.ts')).href,
)
const { isAllowedAuthorityUrl, authorityTierForUrl, authorityScore } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityAllowlist.ts')).href,
)
const { evaluateSeedPage } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityMatch.ts')).href,
)
const { firmPagePassesTopicGate } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityTopicGate.ts')).href,
)
const { prepareAuthorityRetrievalText } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/authorityQueryRewrite.ts')).href,
)

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/authoritySeed.json'), 'utf8'))
const firmIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityFirmIndex.json'), 'utf8'),
)
const exaIndex = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src/data/authorityExaIndex.json'), 'utf8'),
)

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
]

/** Finer niches for leftover analysis (first match wins). */
const NICHE_RULES = [
  ['criminal procedure / defence tactics', /\b(defendant|defence|did not mention|questioned|jury|nullif|plea|sentenc|breach|crown court|magistrates|disclosure|cps|caution|nfa\b|bail)\b/i],
  ['solicitor / barrister complaints', /\b(solicitor|barrister|lawyer|sra|legal ombudsman|negligence).{0,40}(complaint|negligen|bad|poor|wrong)|complain.{0,30}(solicitor|lawyer|barrister)\b/i],
  ['civil procedure / court forms', /\b(claim form|n1\b|defence form|directions|hearing|injunction|witness statement|appeal|county court|small claims|letter before action|particulars)\b/i],
  ['scams / spam / cold calls', /\b(scam|spam|phishing|cold call|emissions compan|nuisance call|robocall)\b/i],
  ['fire / safety / alarms', /\b(fire alarm|smoke alarm|fire safety|malfunctioning)\b/i],
  ['utilities / energy / telecoms', /\b(electricity|gas|water|broadband|ofcom|ofgem|smart meter|energy bill|provider)\b/i],
  ['taxes / HMRC / self-assessment', /\b(hmrc|tax return|self.?assess|vat|capital gains|income tax)\b/i],
  ['local council / planning / noise', /\b(council|planning permission|noise complaint|antisocial|bin|fly.?tip|pothole)\b/i],
  ['relationship money / separation (non-divorce)', /\b(split|ex[- ]?partner|boyfriend|girlfriend|separated).{0,50}(money|account|joint|belongings|caravan)|long term partner\b/i],
  ['contracts / memberships / subscriptions', /\b(membership|subscription|gym|renewed|contract|agreement|nda|terms of service)\b/i],
  ['defamation / online speech', /\b(defamat|libel|slander|reputation|false allegation)\b/i],
  ['weapons / knives / luggage rules', /\b(knife|weapon|luggage|airport security|prohibited)\b/i],
  ['property rights / trespass / smell', /\b(trespass|smell|odour|access right|adverse possession|squatter)\b/i],
  ['professional regulation / licensing', /\b(licence|license|regulated|ofsted|fca|sra|professional body)\b/i],
  ['mental health / capacity', /\b(mental health|capacity|sectioned|doctors?\s*powers|best interests)\b/i],
  ['charity / trusts / clubs', /\b(charity|trust|club|committee|constitution)\b/i],
  ['media / filming / press', /\b(filming|press|journalist|photograph|media)\b/i],
  ['gambling / lottery', /\b(gambling|betfair|casino|lottery|betting)\b/i],
  ['military / veterans', /\b(army|navy|raf|veteran|mod\b|military)\b/i],
  ['scotland / NI / wales specific', /\b(scotland|scottish|northern ireland|\bn\.?i\.?\b|wales|welsh)\b/i],
  ['hypothetical / academic legal Q', /\b(is it legal|hypothetic|in theory|what if|would they|curious)\b/i],
]

function areaFor(text) {
  for (const { area, re } of AREA_RULES) if (re.test(text)) return area
  return 'other / unclassified'
}

function nicheFor(text) {
  for (const [name, re] of NICHE_RULES) if (re.test(text)) return name
  return 'uncategorised residual'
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

/** True if any offline authority page matches (early exit). */
function hasHit(text, taxMatter) {
  const prep = prepareAuthorityRetrievalText({ original: text || '' })
  const t = prep.retrievalText.toLowerCase()
  const gateMatter = suggestMatter(t, taxMatter)
  for (const page of [...seed.pages, ...(exaIndex.pages || [])]) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    if (evaluateSeedPage(t, page).ok) return true
  }
  for (const page of firmIndex.pages) {
    if (!isAllowedAuthorityUrl(page.url)) continue
    if (!firmPagePassesTopicGate(page, gateMatter)) continue
    const ev = evaluateSeedPage(t, page)
    if (!ev.ok) continue
    if (!ev.matched.some((m) => String(m).includes(' ')) || ev.matchPts < 24) continue
    return true
  }
  return false
}

if (!fs.existsSync(cachePath)) {
  console.error(`Missing cache ${cachePath} — run audit first`)
  process.exit(1)
}

const posts = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
console.error(`Scanning ${posts.length} cached posts for empties…`)

const empties = []
for (let i = 0; i < posts.length; i++) {
  const p = posts[i]
  const text = `${p.title || ''}\n\n${p.selftext || ''}`
  const tax = classifyUkTaxonomy(text)
  if (!hasHit(text, tax?.matterType || 'unknown')) {
    const area = areaFor(text)
    const niche = nicheFor(text)
    empties.push({
      id: p.id,
      title: (p.title || '').slice(0, 160),
      area,
      niche,
      flair: p.link_flair_text || '',
      url: `https://www.reddit.com/r/LegalAdviceUK/comments/${p.id}/`,
    })
  }
  if (i % 50 === 0) process.stderr.write(`\r  ${i + 1}/${posts.length} empties=${empties.length}   `)
}
process.stderr.write('\n')

const byNiche = new Map()
const byArea = new Map()
for (const e of empties) {
  byNiche.set(e.niche, (byNiche.get(e.niche) || 0) + 1)
  byArea.set(e.area, (byArea.get(e.area) || 0) + 1)
}
const nichesSorted = [...byNiche.entries()].sort((a, b) => b[1] - a[1])
const areasSorted = [...byArea.entries()].sort((a, b) => b[1] - a[1])

const examplesByNiche = {}
for (const e of empties) {
  if (!examplesByNiche[e.niche]) examplesByNiche[e.niche] = []
  if (examplesByNiche[e.niche].length < 8) examplesByNiche[e.niche].push(e.title)
}

const out = {
  at: new Date().toISOString(),
  days: DAYS,
  postsUsable: posts.length,
  emptyCount: empties.length,
  offlineHitRate: Number(((posts.length - empties.length) / posts.length).toFixed(3)),
  niches: Object.fromEntries(nichesSorted),
  areas: Object.fromEntries(areasSorted),
  examplesByNiche,
  empties,
}

const jsonPath = path.join(META_AB, `20260821_laukh-empty-niches-${DAYS}d.json`)
const mdPath = path.join(META_AB, `20260821_laukh-empty-niches-${DAYS}d.md`)

let md = `# Remaining empties — niche breakdown (${DAYS}d)

Generated: ${out.at}  
Empties: **${empties.length}** / ${posts.length} (hit rate ${(out.offlineHitRate * 100).toFixed(1)}%)

## Niches (fine-grained)

| Niche | Count |
|---|---:|
${nichesSorted.map(([k, n]) => `| ${k} | ${n} |`).join('\n')}

## Audit areas (coarse)

| Area | Count |
|---|---:|
${areasSorted.map(([k, n]) => `| ${k} | ${n} |`).join('\n')}

## Example titles by niche

`
for (const [niche, n] of nichesSorted) {
  md += `### ${niche} (${n})\n`
  for (const t of examplesByNiche[niche] || []) md += `- ${t}\n`
  md += '\n'
}

fs.writeFileSync(jsonPath, JSON.stringify(out, null, 2))
fs.writeFileSync(mdPath, md)
console.log(JSON.stringify({ emptyCount: empties.length, niches: Object.fromEntries(nichesSorted), report: mdPath }, null, 2))
