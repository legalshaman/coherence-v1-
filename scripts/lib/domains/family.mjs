/** @type {import('./_types.mjs').DomainConfig} */
export default {
  id: 'family',
  label: 'Family law',
  matterTypes: ['family'],
  framePrefix: 'fam-',
  sourceCollections: ['citizens-advice', 'advicenow', 'govuk', 'lawhive', 'taylor-rose', 'wiki-guides'],
  wikiGuideAreas: ['Family and Relationships'],
  articleMatch:
    /divorce|family|child.?arrangement|custody|domestic.?abuse|injunction|separation|care.?order|contact.?order|non.?molestation/i,
  articleExclude: /energy|gas.?electr|electricity|tariff|compare-dom|better.?energy|smart.?meter/i,
  maxArticles: 350,
  pathways: [
    {
      id: 'children',
      frameIds: ['fam-children'],
      title: 'Children / arrangements',
      summary: 'Child arrangements, contact, and care concerns.',
      match: /child|custody|contact|arrangement|care.?order/,
      preferIds: [],
    },
    {
      id: 'divorce-finance',
      frameIds: ['fam-divorce'],
      title: 'Divorce / separation finances',
      summary: 'Ending a relationship and sorting finances.',
      match: /divorce|separat|financial.?remedy|ancillary/,
      preferIds: [],
    },
    {
      id: 'domestic-abuse',
      frameIds: ['fam-domestic'],
      title: 'Domestic abuse / protection',
      summary: 'Protective orders and safety pathways.',
      match: /domestic.?abuse|non.?molestation|injunction|harass|stalk|violence.?against|forced.?marriage/,
      preferIds: [],
    },
  ],
  entities: [
    {
      id: 'child-arrangements',
      title: 'Child arrangements order',
      aliases: ['CAO', 'child arrangements'],
      match: /child.?arrangement/,
      frameIds: ['fam-children'],
    },
    {
      id: 'non-molestation',
      title: 'Non-molestation order',
      aliases: ['non-molestation'],
      match: /non.?molestation/,
      frameIds: ['fam-domestic'],
    },
  ],
}
