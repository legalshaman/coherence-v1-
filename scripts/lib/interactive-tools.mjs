/**
 * Interactive open tools (decision trees, checkers) indexed as first-class wiki entities.
 * Curated entries are merged with any /decision-trees/ URLs found in catalogues at compile time.
 */

/** @typedef {{
 *   id: string
 *   domainIds: string[]
 *   pathwayIds?: string[]
 *   title: string
 *   detail: string
 *   url: string
 *   when: RegExp
 *   keywords?: string[]
 *   provider?: string
 * }} CuratedTool */

/** @type {CuratedTool[]} */
export const CURATED_INTERACTIVE_TOOLS = [
  {
    id: 'tool-cab-used-car-decision-tree',
    domainIds: ['consumer'],
    pathwayIds: ['pathway-faulty-goods'],
    title: 'Citizens Advice: Problem with a used car (decision tree)',
    detail:
      'Interactive open tool — starts with where you bought the car (trader or private seller) and branches to the remedies that usually apply.',
    url: 'https://www.citizensadvice.org.uk/decision-trees/problem-with-a-used-car/',
    when: /\bcar\b|vehicle|dealer|garage|mot\b|battery|fault codes?|used car|motor/i,
    keywords: ['car', 'vehicle', 'dealer', 'used car', 'decision tree'],
    provider: 'Citizens Advice',
  },
]

const DECISION_TREE_RE = /\/decision-trees?\//i

/**
 * @param {import('./domains/_types.mjs').DomainConfig} domain
 * @param {{ shortId: string; title: string; sourceUrl?: string; keywords?: string[] }[]} articles
 */
export function discoverInteractiveTools(domain, articles) {
  const tools = new Map()

  for (const t of CURATED_INTERACTIVE_TOOLS) {
    if (!t.domainIds.includes(domain.id)) continue
    tools.set(t.id, { ...t, origin: 'curated' })
  }

  for (const a of articles) {
    const url = (a.sourceUrl || '').trim()
    if (!url || !DECISION_TREE_RE.test(url)) continue
    const id = `tool-${slugFromUrl(url)}`.slice(0, 80)
    if (tools.has(id)) continue
    tools.set(id, {
      id,
      domainIds: [domain.id],
      pathwayIds: [],
      title: `${a.title} (decision tree)`,
      detail: `Interactive open decision tree from ${providerFromUrl(url)}.`,
      url,
      when: /.*/i,
      keywords: [...(a.keywords || []), 'decision tree'],
      provider: providerFromUrl(url),
      origin: 'catalogue',
    })
  }

  return [...tools.values()]
}

/**
 * @param {ReturnType<typeof discoverInteractiveTools>[number][]} tools
 * @param {string} pathwayId
 */
export function toolsForPathway(tools, pathwayId) {
  return tools.filter(
    (t) =>
      !t.pathwayIds?.length ||
      t.pathwayIds.includes(pathwayId) ||
      t.pathwayIds.some((p) => pathwayId.endsWith(p.replace(/^pathway-/, ''))),
  )
}

function slugFromUrl(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean)
    return parts.join('-').toLowerCase().replace(/[^a-z0-9-]+/g, '-')
  } catch {
    return 'interactive-tool'
  }
}

function providerFromUrl(url) {
  if (/citizensadvice\.org\.uk/i.test(url)) return 'Citizens Advice'
  if (/gov\.uk/i.test(url)) return 'GOV.UK'
  if (/advicenow\.org\.uk/i.test(url)) return 'Advicenow'
  return 'Open source'
}

/**
 * @param {ReturnType<typeof discoverInteractiveTools>[number]} tool
 * @param {string} domainLabel
 */
export function buildToolPage(tool, domainLabel) {
  const body = [
    `# ${tool.title}`,
    '',
    `> Interactive tool · ${domainLabel} · not legal advice`,
    '',
    tool.detail,
    '',
    `**Provider:** ${tool.provider || 'Open source'}`,
    '',
    `**Open:** [${tool.title}](${tool.url})`,
    '',
    '## When to use',
    '',
    'Use this when the matched pathway or your situation involves the topics above — it usually asks branching questions instead of expecting you to read long static pages first.',
  ].join('\n')

  return {
    id: tool.id,
    kind: 'tool',
    title: tool.title,
    jurisdiction: 'UK',
    frameIds: [],
    primaryUrl: tool.url,
    sourceIds: [],
    sourceUrls: [tool.url],
    contradictions: [],
    snippet: tool.detail,
    path: `tools/${tool.id}.md`,
    keywords: [...(tool.keywords || []), 'decision tree', 'interactive', tool.provider || ''].filter(
      (w) => w && w.length > 2,
    ),
    authority: 'secondary',
    body,
    toolMeta: {
      url: tool.url,
      detail: tool.detail,
      when: tool.when.source,
      provider: tool.provider,
      pathwayIds: tool.pathwayIds || [],
    },
  }
}
