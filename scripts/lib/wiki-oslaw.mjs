/**
 * OSLAW compile-time enrichment: pathway rights, steps, and tool links written into wiki markdown.
 * Query-time code reads the parsed structure from wiki JSON (Karpathy compile-once pattern).
 */
import { chatJson } from './openrouter.mjs'

/** @typedef {{ text: string; sourceUrl?: string; sourceTitle?: string }} RightsBullet */
/** @typedef {{
 *   id: string
 *   label: string
 *   detail: string
 *   sourceUrl?: string
 *   sourceTitle?: string
 *   toolId?: string
 *   when?: string
 * }} OslawStep */
/** @typedef {{
 *   rightsOverview: string
 *   rightsBullets: RightsBullet[]
 *   steps: OslawStep[]
 *   toolIds: string[]
 *   origin: 'rules' | 'llm'
 *   enrichedAt?: string
 * }} OslawContent */

const RIGHTS_BY_PATHWAY = {
  'pathway-faulty-goods': {
    overview:
      'When you buy goods or pay for a service in the UK, consumer law usually expects them to be of satisfactory quality, as described, and fit for purpose. For used cars, open guidance distinguishes trader vs private seller routes and describes repair, rejection, and refund options. A warranty or guarantee, if offered, usually sits alongside those rights.',
    bullets: [
      'Goods and services should match what was described and be fit for their usual purpose.',
      'For used cars, CAB’s decision tree starts with where you bought the car (trader or private seller) — rights differ between those routes.',
      'You may be able to ask for repair, replacement, price reduction, or rejection/refund depending on timing and fault.',
      'A warranty or guarantee claim can run in parallel with statutory consumer rights.',
    ],
  },
  'pathway-refund-cancel': {
    overview:
      'Consumer contracts often include cooling-off periods for distance sales, and chargeback or cancellation rights may apply depending on how you paid and what you bought. Open guidance describes when you can cancel, what refunds are due, and how to escalate if a trader refuses.',
    bullets: [
      'Distance / online purchases may have a statutory cooling-off period for many goods and services.',
      'If a trader refuses a refund you believe you are owed, open guidance covers written complaints and ADR routes.',
      'Card chargebacks and Section 75 claims may be options for certain card payments — check eligibility in open sources.',
    ],
  },
  'pathway-trader-practices': {
    overview:
      'Mis-selling, scams, and unfair contract terms are covered by consumer protection rules and regulator guidance. Open sources describe how to complain, report traders, and challenge unfair terms.',
    bullets: [
      'Traders must not use unfair commercial practices or misleading information.',
      'Unfair contract terms may be unenforceable — open guidance explains how to challenge them.',
      'You can report scams and persistent bad practice to trading standards via open complaint routes.',
    ],
  },
}

const GENERIC_RIGHTS = {
  overview:
    'Open UK guidance for this area describes common rights and remedies. What applies depends on your contract, timing, and whether you dealt with a business or private individual. Use the linked official pages to check specifics.',
  bullets: [
    'Start with the primary linked open source for this pathway.',
    'Keep evidence: contracts, receipts, photos, and messages.',
    'Put complaints in writing with a clear deadline before escalating.',
  ],
}

/** Rules-based step templates keyed by pathway page id. */
const STEP_TEMPLATES = {
  'pathway-faulty-goods': [
    {
      id: 'decision-tree',
      label: 'Run the Citizens Advice used-car decision tree',
      detail:
        'This open interactive tool asks where you bought the car (trader vs private seller) and walks you through repair, rejection, and refund options step by step.',
      toolId: 'tool-cab-used-car-decision-tree',
      when: '\\bcar\\b|vehicle|dealer|garage|mot\\b|battery|fault codes?|used car',
    },
    {
      id: 'evidence',
      label: 'Gather proof of the fault and what was promised',
      detail:
        'Keep receipts or invoices, photos/videos, fault codes, and any messages where the trader or dealer said the problem was fixed.',
    },
    {
      id: 'rights-car',
      label: 'Read the static “Problem with a used car” rights page',
      detail:
        'Alongside the decision tree, this page summarises when you may have a right to repair, repair costs, or money back — and common exceptions.',
      sourcePrefer: /problems-with-a-used-car|problem-with-a-used-car/,
      when: '\\bcar\\b|vehicle|dealer|garage|mot\\b|battery|fault codes?',
    },
    {
      id: 'rights-general',
      label: 'Check your rights when goods or services are faulty',
      detail:
        'Open guidance covers repair, replacement, and short-term rejection rights under consumer law.',
      sourcePrefer: /faulty-goods|not-as-described|somethings-gone-wrong-with-a-purchase/,
      when: '^(?!.*\\b(car|vehicle|dealer|garage|battery|mot)\\b)',
    },
    {
      id: 'warranty',
      label: 'If a warranty or guarantee was offered, follow that route too',
      detail:
        'Warranty claims sit alongside statutory rights — check deadlines, what is covered, and how to claim.',
      sourcePrefer: /warranty|guarantee/,
      when: 'warrant|guarante|rectif|replaced|repair|dealer|garage|claim',
    },
    {
      id: 'complain',
      label: 'Put a written complaint to the trader or dealer',
      detail:
        'Use an open template letter: state the fault, what you want (repair, replace, or refund), and a clear deadline.',
      sourcePrefer: /template-letters|letter-to-complain|faulty-goods/,
    },
    {
      id: 'escalate',
      label: 'If they still refuse — refund, ADR, or court pathways',
      detail:
        'Next open options are usually: formal refund/cancellation guidance, alternative dispute resolution, then small claims if needed.',
      sourcePrefer: /refund|cancel|chargeback|trader|unfair/,
    },
  ],
  'pathway-refund-cancel': [
    {
      id: 'cooling-off',
      label: 'Check if a cooling-off period applies',
      detail: 'Distance and online sales often have cancellation windows — open guidance explains exceptions.',
      sourcePrefer: /cooling.?off|cancel|distance/,
    },
    {
      id: 'written',
      label: 'Cancel or request a refund in writing',
      detail: 'State what you bought, when, and what refund you expect. Keep proof of sending.',
      sourcePrefer: /cancel|refund|return/,
    },
    {
      id: 'chargeback',
      label: 'If paid by card, check chargeback or Section 75 routes',
      detail: 'Open banking guidance covers when card schemes may help recover money.',
      sourcePrefer: /chargeback|section.?75|credit.?card/,
      when: 'card|credit|debit|chargeback|bank',
    },
    {
      id: 'escalate',
      label: 'Escalate via ADR or small claims if the trader refuses',
      detail: 'Open sources describe alternative dispute resolution and court thresholds.',
      sourcePrefer: /adr|ombudsman|small.?claims/,
    },
  ],
}

const GENERIC_STEPS = [
  {
    id: 'orient',
    label: 'Read the primary open guidance for this pathway',
    detail: 'Start with the top linked official page to understand the usual rights and process.',
  },
  {
    id: 'evidence',
    label: 'Collect documents and a short timeline',
    detail: 'Gather contracts, receipts, photos, and messages in date order.',
  },
  {
    id: 'complain',
    label: 'Put your ask in writing with a deadline',
    detail: 'State what happened, what you want, and when you expect a response.',
  },
  {
    id: 'escalate',
    label: 'Use open escalation routes if there is no useful reply',
    detail: 'Official guidance covers ombudsman, ADR, and court options for this area.',
  },
]

/**
 * @param {string} pathwayId
 * @param {{ title: string; summary: string }} pathwayDef
 * @param {{ title: string; sourceUrl?: string; authority?: string }[]} linked
 * @param {{ id: string; title: string; snippet?: string; primaryUrl?: string }[]} topicPages
 * @param {{ id: string; title: string; url: string; detail: string }[]} tools
 */
export function buildRuleBasedOslaw(pathwayId, pathwayDef, linked, topicPages, tools) {
  const rightsBase = RIGHTS_BY_PATHWAY[pathwayId] ?? {
    overview: GENERIC_RIGHTS.overview,
    bullets: [...GENERIC_RIGHTS.bullets],
  }

  const rightsBullets = rightsBase.bullets.map((text) => {
    const cite = pickCite(linked, topicPages, text)
    return cite ? { text, sourceUrl: cite.url, sourceTitle: cite.title } : { text }
  })

  const templates = STEP_TEMPLATES[pathwayId] ?? GENERIC_STEPS
  const steps = templates.map((t) => {
    /** @type {OslawStep} */
    const step = {
      id: t.id,
      label: t.label,
      detail: t.detail,
      ...(t.when ? { when: t.when } : {}),
      ...(t.toolId ? { toolId: t.toolId } : {}),
    }
    if (t.sourcePrefer) {
      const cite = linked.find((a) => t.sourcePrefer.test(a.sourceUrl || ''))
      if (cite?.sourceUrl) {
        step.sourceUrl = cite.sourceUrl
        step.sourceTitle = cite.title
      }
    }
    if (!step.sourceUrl && !step.toolId && linked[0]?.sourceUrl) {
      step.sourceUrl = linked[0].sourceUrl
      step.sourceTitle = linked[0].title
    }
    return step
  })

  const toolIds = tools.map((t) => t.id)

  return {
    rightsOverview: rightsBase.overview,
    rightsBullets,
    steps,
    toolIds,
    origin: 'rules',
    enrichedAt: new Date().toISOString(),
  }
}

function pickCite(linked, topicPages, text) {
  const blob = text.toLowerCase()
  const pool = [
    ...linked.map((a) => ({ title: a.title, url: a.sourceUrl || '' })),
    ...topicPages.map((t) => ({ title: t.title, url: t.primaryUrl || '' })),
  ].filter((x) => x.url)
  if (/car|vehicle|dealer/.test(blob)) {
    const hit = pool.find((p) => /used.?car|buying.?a.?car|problem-with-a-used-car/i.test(p.url))
    if (hit) return hit
  }
  return pool[0]
}

/**
 * @param {OslawContent} oslaw
 * @param {{ id: string; title: string; url: string }[]} tools
 */
export function formatOslawMarkdown(oslaw, tools = []) {
  const lines = [
    '## OSLAW rights',
    '',
    oslaw.rightsOverview,
    '',
  ]

  for (const b of oslaw.rightsBullets) {
    if (b.sourceUrl) {
      lines.push(`- ${b.text} — [${b.sourceTitle || 'Source'}](${b.sourceUrl})`)
    } else {
      lines.push(`- ${b.text}`)
    }
  }

  lines.push('', '## OSLAW steps', '')
  let n = 1
  for (const s of oslaw.steps) {
    let cite = ''
    if (s.toolId) {
      const tool = tools.find((t) => t.id === s.toolId)
      cite = tool ? ` → [${tool.title}](${tool.url})` : ` → tool:${s.toolId}`
    } else if (s.sourceUrl) {
      cite = ` → [${s.sourceTitle || 'Open guidance'}](${s.sourceUrl})`
    }
    const whenSuffix = s.when ? ` <!-- when:${s.when} -->` : ''
    lines.push(`${n}. **${s.label}** — ${s.detail}${cite}${whenSuffix}`)
    n += 1
  }

  if (tools.length) {
    lines.push('', '## Interactive tools', '')
    for (const t of tools) {
      lines.push(`- [${t.title}](${t.url}) · wiki:${t.id}`)
    }
  }

  return lines.join('\n')
}

/**
 * Parse OSLAW sections from compiled pathway markdown.
 * @param {string} body
 * @returns {OslawContent | null}
 */
export function parseOslawFromBody(body) {
  const rightsMatch = body.match(/## OSLAW rights\s*\n+([\s\S]*?)(?=\n## |\n$)/i)
  const stepsMatch = body.match(/## OSLAW steps\s*\n+([\s\S]*?)(?=\n## |\n$)/i)
  const toolsMatch = body.match(/## Interactive tools\s*\n+([\s\S]*?)(?=\n## |\n$)/i)
  if (!rightsMatch && !stepsMatch) return null

  const rightsBlock = rightsMatch?.[1] || ''
  const lines = rightsBlock.trim().split('\n')
  const rightsOverview = (lines.find((l) => l.trim() && !l.startsWith('-')) || '').trim()
  const rightsBullets = []
  for (const line of lines) {
    const m = line.match(/^-\s+(.+?)(?:\s+—\s+\[([^\]]+)\]\(([^)]+)\))?$/)
    if (!m) continue
    rightsBullets.push({
      text: m[1].trim(),
      ...(m[3] ? { sourceTitle: m[2], sourceUrl: m[3] } : {}),
    })
  }

  const steps = []
  const stepLines = (stepsMatch?.[1] || '').split('\n')
  for (const line of stepLines) {
    const m = line.match(
      /^\d+\.\s+\*\*([^*]+)\*\*\s+—\s+(.+?)(?:\s+→\s+\[([^\]]+)\]\(([^)]+)\))?(?:\s+<!--\s+when:([^>]+)\s+-->)?$/,
    )
    if (!m) continue
    const [, label, detail, citeTitle, citeUrl, when] = m
    const step = {
      id: slugify(label),
      label: label.trim(),
      detail: detail.trim(),
    }
    if (when) step.when = when.trim()
    if (citeUrl?.startsWith('tool:')) {
      step.toolId = citeUrl.replace(/^tool:/, '')
    } else if (citeUrl) {
      step.sourceUrl = citeUrl
      step.sourceTitle = citeTitle
    }
    steps.push(step)
  }

  const toolIds = []
  if (toolsMatch) {
    for (const line of toolsMatch[1].split('\n')) {
      const m = line.match(/wiki:(tool-[a-z0-9-]+)/i)
      if (m) toolIds.push(m[1])
    }
  }

  if (!rightsOverview && !steps.length) return null

  return {
    rightsOverview,
    rightsBullets,
    steps,
    toolIds,
    origin: 'rules',
  }
}

function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
}

/**
 * Optional LLM rewrite of OSLAW content grounded in linked source previews.
 * @param {OslawContent} base
 * @param {{ title: string; summary: string }} pathwayDef
 * @param {{ title: string; sourceUrl?: string; bodyPreview?: string; description?: string }[]} linked
 */
export async function enrichOslawWithLlm(base, pathwayDef, linked) {
  const system = `You enrich a UK legal wiki pathway page for an open-source research tool (OSLAW).

Rules:
- Use ONLY the provided source excerpts. Do not invent statutes, deadlines, or outcomes.
- Plain language. NOT legal advice. No "you will win" / "you should sue".
- Return JSON: {
  "rightsOverview": string (2-4 sentences),
  "rightsBullets": [{"text": string, "sourceUrl"?: string, "sourceTitle"?: string}],
  "steps": [{"id": string, "label": string, "detail": string, "sourceUrl"?: string, "sourceTitle"?: string, "toolId"?: string, "when"?: string}]
}
- Keep 4-8 steps. Preserve toolId and when filters from the draft when still relevant.
- Cite sourceUrl only from provided sources.`

  const user = JSON.stringify(
    {
      pathway: pathwayDef.title,
      summary: pathwayDef.summary,
      draft: base,
      sources: linked.slice(0, 8).map((a) => ({
        title: a.title,
        url: a.sourceUrl,
        excerpt: (a.bodyPreview || a.description || '').slice(0, 500),
      })),
    },
    null,
    2,
  )

  const raw = await chatJson({
    system,
    user,
    purpose: 'compile_wiki',
    caller: 'wiki-oslaw',
  })
  if (!raw) return base

  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()
    const data = JSON.parse(cleaned)
    const overview = String(data.rightsOverview || '').trim()
    const bullets = (data.rightsBullets || [])
      .map((b) => ({
        text: String(b.text || '').trim(),
        ...(b.sourceUrl ? { sourceUrl: b.sourceUrl, sourceTitle: b.sourceTitle } : {}),
      }))
      .filter((b) => b.text.length > 20)
    const steps = (data.steps || [])
      .map((s) => ({
        id: String(s.id || slugify(s.label || 'step')).slice(0, 48),
        label: String(s.label || '').trim(),
        detail: String(s.detail || '').trim(),
        ...(s.sourceUrl ? { sourceUrl: s.sourceUrl, sourceTitle: s.sourceTitle } : {}),
        ...(s.toolId ? { toolId: s.toolId } : {}),
        ...(s.when ? { when: String(s.when) } : {}),
      }))
      .filter((s) => s.label && s.detail)

    if (overview.length < 40 || bullets.length < 2 || steps.length < 2) return base

    return {
      ...base,
      rightsOverview: overview,
      rightsBullets: bullets.slice(0, 7),
      steps: steps.slice(0, 10),
      origin: 'llm',
      enrichedAt: new Date().toISOString(),
    }
  } catch {
    return base
  }
}

/**
 * @param {OslawContent} oslaw
 */
export function oslawToJsonFields(oslaw) {
  return {
    oslawRightsOverview: oslaw.rightsOverview,
    oslawRightsBullets: oslaw.rightsBullets,
    oslawSteps: oslaw.steps,
    oslawToolIds: oslaw.toolIds,
    oslawOrigin: oslaw.origin,
    oslawEnrichedAt: oslaw.enrichedAt,
  }
}
