/** @type {import('./_types.mjs').DomainConfig} */
export default {
  id: 'consumer',
  label: 'Consumer rights',
  matterTypes: ['consumer'],
  framePrefix: 'cons-',
  sourceCollections: ['citizens-advice', 'advicenow', 'govuk', 'lawhive', 'taylor-rose', 'wiki-guides'],
  wikiGuideAreas: ['Consumer Rights'],
  articleMatch:
    /consumer|refund|faulty|guarantee|warranty|trader|goods|cancellation|distance.?selling|unfair.?term/i,
  maxArticles: 300,
  pathways: [
    {
      id: 'refund-cancel',
      frameIds: ['cons-refund'],
      title: 'Refund / cancellation',
      summary: 'Getting money back or ending a consumer contract.',
      match: /refund|cancel|return|chargeback|cooling.?off/,
      preferIds: [],
    },
    {
      id: 'faulty-goods',
      frameIds: ['cons-faulty'],
      title: 'Faulty goods / services',
      summary: 'Quality, description, and fitness problems.',
      match: /faulty|broken|not.?as.?described|guarantee|warranty|repair/,
      preferIds: [],
    },
    {
      id: 'trader-practices',
      frameIds: ['cons-trader'],
      title: 'Trader / unfair practices',
      summary: 'Mis-selling, scams, and unfair contract terms.',
      match: /trader|scam|mis-?sell|unfair.?term|cma/,
      preferIds: [],
    },
  ],
  entities: [
    {
      id: 'consumer-rights-act',
      title: 'Consumer Rights Act pathways',
      aliases: ['CRA', 'consumer rights'],
      match: /consumer.?rights/,
      frameIds: ['cons-faulty', 'cons-refund'],
    },
  ],
}
