/** @type {import('./_types.mjs').DomainConfig} */
export default {
  id: 'employment',
  label: 'Employment',
  matterTypes: ['employment'],
  framePrefix: 'emp-',
  sourceCollections: [
    'citizens-advice',
    'advicenow',
    'acas',
    'govuk',
    'lawhive',
    'taylor-rose',
    'wiki-guides',
  ],
  wikiGuideAreas: ['Work and Employment'],
  // Tight work-rights match — exclude benefits ESA / debt-and-money wage attachment noise
  articleMatch:
    /\b(unfair.?dismiss|constructive.?dismiss|redundan|acas|employment tribunal|holiday pay|national minimum wage|living wage|employment contract|sick pay|workplace discrimination|whistleblow|maternity|paternity|flexible working|zero.?hours|paid less|getting paid|employment rights|\/work\/|work-check|work-getting|work-if-your|work-problems)/i,
  articleExclude:
    /debt-and-money|benefit-tribunals|employment-and-support-allowance|\besa\b|universal-credit|disability-living-allowance|workplace-pensions|preparing-your-finances|debt-relief|debt-management|creditor-takes-money/i,
  excludeTopics: [/^\s*debt\s*$/i, /^\s*benefits\s*$/i, /^\s*money\s*$/i],
  maxArticles: 350,
  pathways: [
    {
      id: 'dismissal',
      frameIds: ['emp-unfair'],
      title: 'Dismissal / unfair dismissal',
      summary: 'Job loss, unfair or wrongful dismissal pathways.',
      match: /dismiss|fired|sacked|constructive/,
      preferIds: [],
    },
    {
      id: 'pay-contract',
      frameIds: ['emp-wages'],
      title: 'Pay / contract',
      summary: 'Wages, holiday pay, and contract problems.',
      match: /wage|pay|holiday|contract|hours|national minimum/,
      preferIds: [],
    },
    {
      id: 'discrimination',
      frameIds: ['emp-discrim'],
      title: 'Discrimination / harassment',
      summary: 'Equality Act workplace issues.',
      match: /discriminat|harass|equalit|whistle/,
      preferIds: [],
    },
    {
      id: 'tribunal-acas',
      frameIds: ['emp-tribunal'],
      title: 'ACAS / employment tribunal',
      summary: 'Early conciliation and tribunal claim pathways.',
      match: /tribunal|acas|early conciliation/,
      preferIds: [],
    },
  ],
  entities: [
    {
      id: 'acas',
      title: 'ACAS early conciliation',
      aliases: ['acas'],
      match: /acas/,
      frameIds: ['emp-tribunal'],
    },
    {
      id: 'unfair-dismissal',
      title: 'Unfair dismissal',
      aliases: ['unfair dismissal'],
      match: /unfair.?dismiss/,
      frameIds: ['emp-unfair'],
    },
  ],
}
