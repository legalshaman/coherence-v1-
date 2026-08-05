/** @type {import('./_types.mjs').DomainConfig} */
export default {
  id: 'debt',
  label: 'Debt / money problems',
  matterTypes: ['debt'],
  framePrefix: 'debt-',
  sourceCollections: [
    'citizens-advice',
    'advicenow',
    'govuk',
    'lawhive',
    'cpr',
    'wiki-guides',
  ],
  wikiGuideAreas: ['Money, Benefits and Debt'],
  articleMatch: /debt|bailiff|ccj|creditor|enforcement|judgment|iva|bankruptcy|breathing.?space|dro/i,
  // Keep CPR money-judgment / enforcement parts; drop unrelated CPR keyword hits
  articleExclude: /procedure-rules\/civil\/rules\/part(?!12|70|73|83|84)/i,
  maxArticles: 300,
  pathways: [
    {
      id: 'enforcement',
      frameIds: ['debt-enforcement'],
      title: 'Enforcement / bailiffs',
      summary: 'Bailiffs, warrants, and enforcement action.',
      match: /bailiff|enforcement|warrant|charging.?order/,
      preferIds: [],
    },
    {
      id: 'ccj',
      frameIds: ['debt-ccj'],
      title: 'County court judgment',
      summary: 'CCJs and court money claims.',
      match: /ccj|county.?court|judgment|money.?claim/,
      preferIds: [],
    },
    {
      id: 'solutions',
      frameIds: ['debt-solution'],
      title: 'Debt solutions',
      summary: 'Breathing space, IVA, DRO, bankruptcy options.',
      match: /iva|bankruptcy|debt.?relief|breathing.?space|dro|budget/,
      preferIds: [],
    },
  ],
  entities: [
    {
      id: 'bailiffs',
      title: 'Bailiffs / enforcement agents',
      aliases: ['bailiff'],
      match: /bailiff/,
      frameIds: ['debt-enforcement'],
    },
    {
      id: 'breathing-space',
      title: 'Breathing space',
      aliases: ['debt respite'],
      match: /breathing.?space/,
      frameIds: ['debt-solution'],
    },
  ],
}
