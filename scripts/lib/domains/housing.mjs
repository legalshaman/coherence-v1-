/** @type {import('./_types.mjs').DomainConfig} */
export default {
  id: 'housing',
  label: 'Housing / landlord–tenant',
  matterTypes: ['housing'],
  framePrefix: 'hous-',
  sourceCollections: [
    'citizens-advice',
    'advicenow',
    'shelter',
    'govuk',
    'lawhive',
    'taylor-rose',
    'cpr',
    'wiki-guides',
  ],
  wikiGuideAreas: ['Home and Housing'],
  // Word-bound \brent\b — bare "rent" matched parental / current / apartment noise
  articleMatch:
    /housing|landlord|tenant|evict|\brent\b|deposit|homeless|disrepair|mould|possession|section.?21|section.?8|tenancy/i,
  // Keep CPR Part 55 (possession); drop unrelated CPR parts that keyword-match "deposit"/"rent"
  articleExclude: /procedure-rules\/civil\/rules\/part(?!55)/i,
  maxArticles: 350,
  pathways: [
    {
      id: 'possession-eviction',
      frameIds: ['hous-possession'],
      title: 'Possession / eviction',
      summary: 'Notice, possession claims, and lock-out / illegal eviction pathways.',
      match: /evict|possession|section.?21|section.?8|bailiff|lock.?out/,
      preferIds: [],
    },
    {
      id: 'disrepair',
      frameIds: ['hous-disrepair'],
      title: 'Disrepair / conditions',
      summary: 'Repairs, damp/mould, and landlord duties.',
      match: /disrepair|mould|mold|damp|repair|hazard|hhSRS/,
      preferIds: [],
    },
    {
      id: 'shared-accommodation',
      frameIds: ['hous-shared'],
      title: 'Shared accommodation / flatmate',
      summary:
        'Flatmates, lodgers, excluded occupiers, joint tenancies, and household disputes in shared housing.',
      match:
        /flatmate|housemate|lodger|subtenant|excluded.?occupier|share[d]?.?accommodation|joint.?tenancy|notice.?to.?quit|licence.?to.?occupy/,
      preferIds: [],
    },
    {
      id: 'deposit-rent',
      frameIds: ['hous-deposit'],
      title: 'Deposit / rent money',
      summary: 'Tenancy deposits, rent arrears, and related money issues.',
      match:
        /tenancy.?deposit|deposit.?protection|holding.?deposit|rent.?arrears|deposit.?back|deposit.?rules|unpaid.?rent/,
      preferIds: [],
    },
    {
      id: 'homelessness',
      frameIds: ['hous-homeless'],
      title: 'Homelessness',
      summary: 'Local authority homelessness duties and emergency housing.',
      match: /homeless|priority need|interim accommodation/,
      preferIds: [],
    },
  ],
  entities: [
    {
      id: 'section-21',
      title: 'Section 21 notice',
      aliases: ['section 21', 'no fault eviction'],
      match: /section.?21/,
      frameIds: ['hous-possession'],
    },
    {
      id: 'tenancy-deposit',
      title: 'Tenancy deposit protection',
      aliases: ['deposit protection', 'TDP'],
      match: /deposit/,
      frameIds: ['hous-deposit'],
    },
  ],
}
