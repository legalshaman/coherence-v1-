/**
 * Shadow comparison: matter_resolution vs legacy heuristic path.
 * Does not affect production output — metrics only.
 */

function setOfSlugs(issues = []) {
  return new Set((issues || []).map((i) => String(i.slug || i).toLowerCase()).filter(Boolean))
}

function jaccard(a, b) {
  if (!a.size && !b.size) return 1
  let inter = 0
  for (const x of a) if (b.has(x)) inter += 1
  const union = a.size + b.size - inter
  return union ? inter / union : 0
}

function relKey(r) {
  return `${r.partyA}|${r.partyB}|${r.type}`.toLowerCase()
}

function eventKey(e) {
  return String(e.description || e.fact || e.rawSpan || e.label || '')
    .toLowerCase()
    .slice(0, 64)
}

/**
 * @param {{ matterFrame?: object, researchPlan?: object }} primary
 * @param {{ matterFrame?: object, brief?: object, taxonomy?: object }} legacy
 */
export function compareMatterResolutionShadow(primary, legacy) {
  const pFrame = primary?.matterFrame || {}
  const lFrame = legacy?.matterFrame || {}
  const pPrimary = setOfSlugs(pFrame.primaryIssues)
  const lPrimary = setOfSlugs(lFrame.primaryIssues || legacy?.taxonomy?.taxonomySlug ? [{ slug: legacy.taxonomy.taxonomySlug }] : [])

  const pRels = new Set((pFrame.relationships || []).map(relKey))
  const lRels = new Set((lFrame.relationships || []).map(relKey))

  const pAmb = new Set((pFrame.ambiguities || []).map((a) => String(a.question || '').toLowerCase().slice(0, 80)))
  const lAmb = new Set(
    (lFrame.ambiguities || legacy?.brief?.openUncertainties || []).map((a) =>
      String(a.question || a.suggestedAsk || '').toLowerCase().slice(0, 80),
    ),
  )

  const pEvents = new Set((pFrame.events || []).map(eventKey))
  const lEvents = new Set(
    (lFrame.events || legacy?.brief?.events || []).map(eventKey),
  )

  const pScope = new Set((pFrame.retrievalScope || primary?.researchPlan?.retrievalScopes || []).map(String))
  const lScope = new Set((lFrame.retrievalScope || []).map(String))

  const metrics = {
    primaryIssueAgreement: jaccard(pPrimary, lPrimary),
    relationshipAgreement: jaccard(pRels, lRels),
    ambiguityAgreement: jaccard(pAmb, lAmb),
    timelineEventAgreement: jaccard(pEvents, lEvents),
    retrievalScopeAgreement: jaccard(pScope, lScope),
    primarySlugMatch:
      pFrame.primaryIssues?.[0]?.slug &&
      (lFrame.primaryIssues?.[0]?.slug || legacy?.taxonomy?.taxonomySlug) &&
      pFrame.primaryIssues[0].slug === (lFrame.primaryIssues?.[0]?.slug || legacy?.taxonomy?.taxonomySlug),
  }

  const overall =
    (metrics.primaryIssueAgreement +
      metrics.relationshipAgreement +
      metrics.ambiguityAgreement +
      metrics.timelineEventAgreement +
      metrics.retrievalScopeAgreement) /
    5

  return {
    metrics,
    overallAgreement: overall,
    summary: [
      `primary issue: ${(metrics.primaryIssueAgreement * 100).toFixed(0)}%${metrics.primarySlugMatch ? ' (top slug match)' : ''}`,
      `relationships: ${(metrics.relationshipAgreement * 100).toFixed(0)}%`,
      `ambiguities: ${(metrics.ambiguityAgreement * 100).toFixed(0)}%`,
      `events: ${(metrics.timelineEventAgreement * 100).toFixed(0)}%`,
      `retrieval scope: ${(metrics.retrievalScopeAgreement * 100).toFixed(0)}%`,
    ].join(' · '),
  }
}
