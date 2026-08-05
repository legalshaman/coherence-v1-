#!/usr/bin/env node
/**
 * Import Legal Shaman V1 platform data into coherence-intake.
 *
 * Sources (default V1 root: ../../V1Legal_Shaman or $V1_ROOT):
 *   - wiki-index.json → Immigration + Getting Help articles
 *   - legal-aid-listings.json → Immigration / Asylum legal aid providers
 *   - signposting-resources.json → curated national signposts
 *   - probono-sources.json → pro bono / law centre entries
 *   - trusted directories (SRA, Law Society, OISC, legal aid finder)
 *
 * Usage:
 *   node scripts/import-v1-platform.mjs
 *   V1_ROOT=/path/to/V1Legal_Shaman node scripts/import-v1-platform.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'src', 'data')

const DEFAULT_V1 = [
  path.resolve(ROOT, '..', '..', '..', 'V1Legal_Shaman'),
  path.resolve('/home/pravda_leno/V1Legal_Shaman'),
]

function resolveV1Root() {
  if (process.env.V1_ROOT) return path.resolve(process.env.V1_ROOT)
  for (const candidate of DEFAULT_V1) {
    if (fs.existsSync(path.join(candidate, 'web', 'data', 'wiki-index.json'))) {
      return candidate
    }
  }
  throw new Error(
    'V1 root not found. Set V1_ROOT to the V1Legal_Shaman directory.',
  )
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

function writeJson(name, data) {
  const dest = path.join(OUT, name)
  fs.writeFileSync(dest, JSON.stringify(data, null, 2) + '\n')
  const mb = (fs.statSync(dest).size / 1e6).toFixed(2)
  console.log(`  wrote ${name} (${mb} MB)`)
  return dest
}

/** Rewrite V1 app-relative URLs to stable public destinations. */
function rewriteUrl(url) {
  if (!url || typeof url !== 'string') return undefined
  if (url.startsWith('/ask-the-shaman')) {
    return 'https://www.gov.uk/browse/visas-immigration'
  }
  if (url.startsWith('/find-a-lawyer')) {
    return 'https://solicitors.lawsociety.org.uk/'
  }
  if (url.startsWith('/')) return undefined
  return url
}

function cleanResource(r) {
  const url = rewriteUrl(r.url)
  const links = (r.links || [])
    .map((l) => ({ text: l.text, url: rewriteUrl(l.url) }))
    .filter((l) => l.url)
  const out = {
    name: r.name,
    description: (r.description || '').trim(),
  }
  if (url) out.url = url
  if (r.phone) out.phone = r.phone
  if (links.length) out.links = links
  // Drop entries that only pointed at V1-internal routes with no external fallback
  if (!out.url && !out.phone && !out.links?.length) return null
  // Drop "Legal Shaman wiki — …" hub cards (V1-internal)
  if (/^Legal Shaman wiki/i.test(out.name)) return null
  return out
}

const SECTION_TO_MATTERS = {
  'Getting Help': ['immigration', 'housing', 'employment', 'family', 'other', 'unknown', 'personal_injury'],
  'Courts and Disputes': ['other', 'unknown'],
  'Home and Housing': ['housing'],
  'Family and Relationships': ['family'],
  'Wills and Planning Ahead': ['other'],
  'Work and Employment': ['employment'],
  'Your Business': ['other', 'employment'],
  'Money, Benefits and Debt': ['other', 'housing'],
  'Consumer Rights': ['other'],
  'Neighbours and Property': ['housing', 'other'],
  'Immigration and Citizenship': ['immigration'],
  'Health and Injury': ['personal_injury'],
  'Driving and Parking': ['other'],
  'Rights and Discrimination': ['employment', 'other', 'immigration'],
  'Crime and Police': ['other'],
  Education: ['other', 'family'],
}

const DIRECTORIES = {
  importedAt: new Date().toISOString(),
  note:
    'Full SRA organisation register lives in V1 Postgres/Meilisearch via live API sync and is not shipped in Git. Use these official directories; refresh legal-aid + signposting via npm run import:v1.',
  entries: [
    {
      id: 'oisc-find',
      title: 'Find an immigration adviser (OISC / GOV.UK)',
      type: 'regulated adviser directory',
      blurb: 'Official directory of regulated immigration advisers — free and paid-for.',
      url: 'https://www.gov.uk/find-an-immigration-adviser',
      matterTypes: ['immigration'],
    },
    {
      id: 'sra-register',
      title: 'SRA Solicitors Register',
      type: 'SRA directory',
      blurb: 'Check whether a firm or solicitor is regulated by the Solicitors Regulation Authority.',
      url: 'https://www.sra.org.uk/consumers/register/',
      searchUrlTemplate:
        'https://www.sra.org.uk/consumers/register/search/?searchText={q}',
      matterTypes: [
        'immigration',
        'housing',
        'employment',
        'family',
        'personal_injury',
        'other',
        'unknown',
        'conveyancing',
      ],
    },
    {
      id: 'law-society-find',
      title: 'Law Society — Find a Solicitor',
      type: 'SRA directory',
      blurb: 'Official Law Society directory of solicitors in England and Wales.',
      url: 'https://solicitors.lawsociety.org.uk/',
      searchUrlTemplate:
        'https://solicitors.lawsociety.org.uk/search/results?LegalIssue={issue}&Location={location}',
      matterTypes: [
        'immigration',
        'housing',
        'employment',
        'family',
        'personal_injury',
        'other',
        'unknown',
        'conveyancing',
      ],
    },
    {
      id: 'govuk-legal-aid',
      title: 'GOV.UK — Find a legal aid adviser',
      type: 'legal aid directory',
      blurb: 'Official tool to find legal aid advisers by problem and location. Check eligibility on GOV.UK.',
      url: 'https://www.gov.uk/legal-aid/search-for-legal-advice',
      matterTypes: [
        'immigration',
        'housing',
        'family',
        'employment',
        'other',
        'unknown',
      ],
    },
    {
      id: 'citizens-advice',
      title: 'Citizens Advice',
      type: 'info / clinic',
      blurb: 'Free, confidential guidance and local referral pathways.',
      url: 'https://www.citizensadvice.org.uk/get-advice/',
      matterTypes: [
        'immigration',
        'housing',
        'employment',
        'family',
        'personal_injury',
        'other',
        'unknown',
      ],
    },
    {
      id: 'lawworks',
      title: 'LawWorks — Free legal help',
      type: 'pro bono',
      blurb: 'Charity connecting people with free legal advice clinics. Availability varies by area.',
      url: 'https://www.lawworks.org.uk/our-services/',
      matterTypes: ['immigration', 'housing', 'employment', 'family', 'other', 'unknown'],
    },
    {
      id: 'advocate',
      title: 'Advocate — Pro bono barristers',
      type: 'pro bono',
      blurb: 'Charity helping find pro bono barrister representation, subject to eligibility and capacity.',
      url: 'https://www.weareadvocate.org.uk/get-legal-help',
      matterTypes: ['immigration', 'housing', 'family', 'other', 'unknown'],
    },
  ],
}

function extractWiki(wikiIndex) {
  const pages = wikiIndex.pages || []
  const imm = []
  const gettingHelp = []

  for (const p of pages) {
    const rel = p.relativePath || ''
    const cat = p.category || ''
    const isImm =
      cat === 'Immigration and Citizenship' ||
      rel.startsWith('Areas/Immigration and Citizenship/')
    const isHelp = cat === 'Getting Help' || rel.startsWith('Getting Help/')

    if (!isImm && !isHelp) continue

    const entry = {
      id: p.id,
      title: p.title,
      category: cat,
      relativePath: rel,
      summary: (p.summary || '').trim(),
      keyInformation: (p.keyInformation || []).filter(Boolean).slice(0, 8),
      practicalGuidance: (p.practicalGuidance || []).filter(Boolean).slice(0, 6),
      relatedOrganisations: p.relatedOrganisations || [],
      sources: (p.sources || []).slice(0, 8),
      // Keep body for keyword search; cap runaway pages
      content: String(p.content || '').slice(0, 12000),
    }

    if (isImm) imm.push(entry)
    if (isHelp) gettingHelp.push(entry)
  }

  return {
    meta: {
      sourceIndexedAt: wikiIndex.meta?.indexedAt ?? null,
      importedAt: new Date().toISOString(),
      sourcePageCount: wikiIndex.meta?.pageCount ?? pages.length,
      immigrationCount: imm.length,
      gettingHelpCount: gettingHelp.length,
    },
    immigration: imm,
    gettingHelp,
  }
}

function extractLegalAid(listings, meta) {
  const imm = listings.filter((i) => {
    const blob = [
      i.category,
      i.subcategory,
      i.description,
      i.legalAidGovCategory,
    ]
      .join(' ')
      .toLowerCase()
    return (
      blob.includes('immigration') ||
      blob.includes('asylum') ||
      i.legalAidGovCategory === 'Immigration' ||
      i.legalAidGovCategory === 'Immigration Asylum'
    )
  })

  return {
    meta: {
      importedAt: new Date().toISOString(),
      sourcePulledAt: meta?.pulled_at_utc ?? null,
      sourcePage: meta?.source_page ?? null,
      sourceTotalListings: meta?.total_listings ?? listings.length,
      immigrationListings: imm.length,
    },
    listings: imm.map((i) => ({
      id: i.id,
      businessName: i.businessName,
      contactName: i.contactName || '',
      phone: i.phone || '',
      email: i.email || '',
      address: i.address || '',
      city: i.city || '',
      postcode: i.postcode || '',
      category: i.category,
      subcategory: i.subcategory,
      description: i.description || '',
      legalAidGovCategory: i.legalAidGovCategory || '',
      isLegalAid: true,
    })),
  }
}

function extractSignposting(raw) {
  const sections = []
  for (const s of raw.sections || []) {
    const resources = (s.resources || []).map(cleanResource).filter(Boolean)
    if (!resources.length) continue
    sections.push({
      title: s.title,
      matterTypes: SECTION_TO_MATTERS[s.title] || ['other', 'unknown'],
      resources,
    })
  }
  return {
    meta: {
      importedAt: new Date().toISOString(),
      sectionCount: sections.length,
      resourceCount: sections.reduce((n, s) => n + s.resources.length, 0),
    },
    sections,
  }
}

function extractProbono(raw) {
  const sources = (raw.sources || []).map((s) => ({
    id: s.id,
    entityType: s.entityType,
    title: s.title,
    description: s.description || '',
    practiceAreas: s.practiceAreas || [],
    eligibility: s.eligibility || '',
    city: s.city || '',
    postcode: s.postcode || '',
    address: s.address || '',
    website: s.website || '',
    phone: s.phone || '',
    openingHours: s.openingHours || '',
    referralRequired: Boolean(s.referralRequired),
    sourceUrl: s.sourceUrl || s.website || '',
    lastVerifiedAt: s.lastVerifiedAt || null,
  }))
  return {
    meta: {
      importedAt: new Date().toISOString(),
      count: sources.length,
    },
    sources,
  }
}

function main() {
  const v1 = resolveV1Root()
  console.log(`Importing from V1: ${v1}`)

  const wikiPath = path.join(v1, 'web', 'data', 'wiki-index.json')
  const laPath = path.join(v1, 'web', 'data', 'legal-aid-listings.json')
  const laMetaPath = path.join(v1, 'web', 'data', 'legal-aid-listings-meta.json')
  const signPath = path.join(v1, 'web', 'data', 'signposting-resources.json')
  const proPath = path.join(v1, 'web', 'data', 'probono-sources.json')

  for (const p of [wikiPath, laPath, signPath, proPath]) {
    if (!fs.existsSync(p)) throw new Error(`Missing ${p}`)
  }

  console.log('Loading wiki-index (large)…')
  const wiki = extractWiki(readJson(wikiPath))
  writeJson('v1WikiKnowledge.json', wiki)

  const laMeta = fs.existsSync(laMetaPath) ? readJson(laMetaPath) : {}
  const legalAid = extractLegalAid(readJson(laPath), laMeta)
  writeJson('v1LegalAidImmigration.json', legalAid)

  const signposting = extractSignposting(readJson(signPath))
  writeJson('v1Signposting.json', signposting)

  const probono = extractProbono(readJson(proPath))
  writeJson('v1Probono.json', probono)

  writeJson('v1Directories.json', DIRECTORIES)

  const manifest = {
    importedAt: new Date().toISOString(),
    v1Root: v1,
    wikiSourceIndexedAt: wiki.meta.sourceIndexedAt,
    counts: {
      immigrationWikiPages: wiki.meta.immigrationCount,
      gettingHelpPages: wiki.meta.gettingHelpCount,
      legalAidImmigration: legalAid.meta.immigrationListings,
      signpostSections: signposting.meta.sectionCount,
      signpostResources: signposting.meta.resourceCount,
      probono: probono.meta.count,
      directories: DIRECTORIES.entries.length,
    },
    files: [
      'v1WikiKnowledge.json',
      'v1LegalAidImmigration.json',
      'v1Signposting.json',
      'v1Probono.json',
      'v1Directories.json',
    ],
  }
  writeJson('v1ImportManifest.json', manifest)
  console.log('Done.', manifest.counts)
}

main()
