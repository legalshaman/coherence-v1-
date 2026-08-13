/**
 * Master Orchestrator — runs subagents, Critic hard gates, 1 retry on fail.
 * Intake: Brief → Taxonomy → Classify → Timeline → Retrieve → Ask → Answer → Cite
 * Answer path: can retry Answer with critique (max 2).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openRouterConfig, beginLlmBudget, getLlmBudget, formatLlmTrace } from './openrouter.mjs'
import {
  runBriefAgent,
  runClassifyAgent,
  runTimelineAgent,
  runRetrieveAgent,
  runAskAgent,
  runAnswerAgent,
  runCiteAgent,
  runHelpMatchAgent,
  runTaxonomyAgent,
  classifyFromMatterFrame,
} from './agents.mjs'
import {
  critiqueClassify,
  critiqueAnswer,
  critiqueAsk,
  critiqueRetrieve,
  critiqueCite,
  critiqueHelpMatch,
  mergeCritiques,
} from './critic.mjs'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const LOG_DIR = path.join(__dir, '../../logs')

function runId() {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function appendRunLog(entry) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    fs.appendFileSync(path.join(LOG_DIR, 'agent-runs.jsonl'), `${JSON.stringify(entry)}\n`)
  } catch {
    // non-fatal
  }
}

/**
 * @param {{ latestText: string, session?: object, heuristicPrompt?: object, frameIds?: string[], mode?: 'intake'|'answer', fixtureId?: string, maxAnswerRetries?: number, brief?: object, taxonomy?: object, matterFrame?: object, matterResolution?: object, researchPlan?: object, skipLegacyLlm?: boolean }} opts
 */
export async function masterOrchestrate({
  latestText,
  session = {},
  heuristicPrompt = null,
  frameIds = [],
  mode = 'intake',
  fixtureId = null,
  maxAnswerRetries = 2,
  brief: briefIn = null,
  taxonomy: taxonomyIn = null,
  matterFrame = null,
  matterResolution = null,
  researchPlan = null,
  skipLegacyLlm = false,
}) {
  const { apiKey, model } = openRouterConfig()
  const id = runId()
  beginLlmBudget({ requestId: id })
  const agents = []
  const critiques = []
  let retries = { brief: 0, answer: 0, ask: 0 }

  const useResolutionPath = Boolean(matterResolution || skipLegacyLlm)

  // --- Brief / Taxonomy (matter_resolution replaces separate LLM calls) ---
  let brief =
    briefIn ||
    matterResolution?.brief ||
    (useResolutionPath
      ? null
      : await runBriefAgent({ latestText, session }))
  if (!brief && useResolutionPath) {
    const { understandBriefHeuristic } = await import('./brief-agent.mjs')
    brief = { agent: 'brief', ...understandBriefHeuristic(latestText, session), source: 'heuristic' }
  }
  agents.push({ name: 'brief', source: brief.source, topicId: brief.topicId, matterType: brief.matterType })

  let taxonomy =
    taxonomyIn ||
    matterResolution?.taxonomy ||
    (useResolutionPath
      ? null
      : await runTaxonomyAgent({ latestText, brief }))
  if (!taxonomy && useResolutionPath) {
    const { resolveTaxonomyFromStory } = await import('./taxonomy-resolve.mjs')
    taxonomy = resolveTaxonomyFromStory({
      latestText,
      clientQuestion: brief?.clientQuestion || '',
      understanding: brief?.understanding || '',
    })
  }
  agents.push({
    name: 'taxonomy',
    slug: taxonomy.taxonomySlug,
    topicId: taxonomy.topicId,
    matterType: taxonomy.matterType,
    confidence: taxonomy.confidence,
    reason: taxonomy.reason,
    source: useResolutionPath ? 'matter_resolution' : taxonomy.reason,
  })

  if (matterResolution) {
    agents.push({
      name: 'matter_resolution',
      source: matterResolution.source,
      canProceed: matterResolution.decision?.canProceed,
      needsClarification: matterResolution.decision?.needsClarification,
      confidence: matterResolution.confidence,
    })
  }

  let classify = runClassifyAgent({ brief, latestText, taxonomy })
  const preStampSlug = classify.taxonomySlug || taxonomy?.taxonomySlug || null
  const frameSlug = matterFrame?.primaryIssues?.[0]?.slug || null
  const legacyDetectorChanged = Boolean(frameSlug && preStampSlug && frameSlug !== preStampSlug)

  if (frameSlug) {
    const stamped = classifyFromMatterFrame(matterFrame, classify)
    classify = {
      ...classify,
      ...stamped,
      searchBoostTerms: matterFrame.concepts?.length
        ? matterFrame.concepts
        : classify.searchBoostTerms,
      preStampTaxonomySlug: preStampSlug,
      legacyDetectorChanged,
      matterFrameStamped: true,
    }
  }

  let cClass = critiqueClassify({
    latestText,
    matterType: classify.matterType,
    topicId: classify.topicId,
    taxonomySlug: classify.taxonomySlug,
  })
  critiques.push({ step: 'classify', ...cClass })

  // When MatterFrame is already canonical, do not let classify retries rewrite it.
  if (!matterFrame && !useResolutionPath && !cClass.ok && retries.brief < 1) {
    retries.brief += 1
    brief = await runBriefAgent({ latestText, session, critique: cClass.critique })
    taxonomy = await runTaxonomyAgent({ latestText, brief, critique: cClass.critique })
    agents.push({
      name: 'taxonomy-retry',
      slug: taxonomy.taxonomySlug,
      topicId: taxonomy.topicId,
      confidence: taxonomy.confidence,
      reason: taxonomy.reason,
    })
    classify = runClassifyAgent({ brief, latestText, critique: cClass.critique, taxonomy })
    cClass = critiqueClassify({
      latestText,
      matterType: classify.matterType,
      topicId: classify.topicId,
      taxonomySlug: classify.taxonomySlug,
    })
    critiques.push({ step: 'classify-retry', ...cClass })
    agents.push({ name: 'brief-retry', source: brief.source, topicId: brief.topicId })
  }

  // Hard fail fallback: force topic from text (legacy rails — skip when MatterFrame / resolution path)
  if (!matterFrame && !useResolutionPath) {
  if (!cClass.ok && /driving ban|disqualif|banned from driving/i.test(latestText)) {
    classify = {
      agent: 'classify',
      matterType: 'crime',
      topicId: 'crime-motoring',
      frameHints: ['crime-motoring'],
      matterConfidence: 0.9,
    }
    brief = { ...brief, matterType: 'crime', topicId: 'crime-motoring' }
    critiques.push({
      step: 'classify-fallback',
      ok: true,
      score: 0.8,
      errors: [],
      critique: 'forced crime-motoring after classify fail',
      retryAgent: null,
    })
  } else if (
    !cClass.ok &&
    (/\bpcns?\b/i.test(latestText) || /penalty charge|parking ticket/i.test(latestText))
  ) {
    classify = {
      agent: 'classify',
      matterType: 'consumer',
      topicId: 'consumer-parking',
      frameHints: ['consumer-parking'],
      matterConfidence: 0.9,
      taxonomySlug: 'parking_pcn',
    }
    brief = { ...brief, matterType: 'consumer', topicId: 'consumer-parking' }
    critiques.push({
      step: 'classify-fallback',
      ok: true,
      score: 0.8,
      errors: [],
      critique: 'forced parking_pcn after classify fail',
      retryAgent: null,
    })
  } else if (!cClass.ok && /neighbour|car\s*port|carport|blocking access/i.test(latestText)) {
    classify = {
      agent: 'classify',
      matterType: 'housing',
      topicId: 'housing-access',
      frameHints: ['hous-access'],
      matterConfidence: 0.9,
    }
    brief = {
      ...brief,
      matterType: 'housing',
      topicId: 'housing-access',
      freshBrief: true,
    }
    critiques.push({
      step: 'classify-fallback',
      ok: true,
      score: 0.8,
      errors: [],
      critique: 'forced housing-access after classify fail',
      retryAgent: null,
    })
  }
  }

  const timeline = runTimelineAgent({ brief, latestText })
  agents.push({ name: 'timeline', eventCount: timeline.eventCount })

  const retrieve = runRetrieveAgent({ latestText, brief, classify, frameIds, matterFrame })
  const cRet = critiqueRetrieve({ topicId: classify.topicId, snippets: retrieve.snippets })
  critiques.push({ step: 'retrieve', ...cRet })
  agents.push({ name: 'retrieve', n: retrieve.snippets.length, layers: retrieve.layers })

  // --- Ask (intake) — from matter_resolution ambiguities when on resolution path ---
  let ask = null
  const resolutionAsk =
    matterResolution?.decision?.needsClarification &&
    (matterResolution.decision.clarificationQuestion ||
      matterResolution.matterFrame?.ambiguities?.find((a) => a.blocking)?.question ||
      brief.openUncertainties?.[0]?.suggestedAsk)

  if (mode === 'intake' && useResolutionPath && resolutionAsk) {
    ask = {
      agent: 'ask',
      id: 'matter-clarification',
      text: resolutionAsk,
      kind: 'open',
      reason: 'matter_resolution blocking ambiguity',
      options: [],
      source: 'matter_resolution',
    }
    agents.push({ name: 'ask', text: ask.text?.slice?.(0, 80), source: 'matter_resolution' })
  } else if (mode === 'intake' && apiKey && !useResolutionPath) {
    ask = await runAskAgent({
      latestText,
      brief,
      classify,
      retrieve,
      heuristicPrompt,
    })
    const cAsk = critiqueAsk({
      ask,
      eventCount: timeline.eventCount,
      storyLen: String(brief.whatHappened || '').length,
      topicId: classify.topicId,
    })
    critiques.push({ step: 'ask', ...cAsk })
    if (!cAsk.ok && retries.ask < 1 && brief.openUncertainties?.[0]) {
      retries.ask += 1
      ask = {
        agent: 'ask',
        id: brief.openUncertainties[0].id,
        text: brief.openUncertainties[0].suggestedAsk,
        kind: 'open',
        reason: brief.openUncertainties[0].whyItMatters,
        options: [],
      }
      critiques.push({
        step: 'ask-retry',
        ok: true,
        score: 0.85,
        errors: [],
        critique: 'used brief uncertainty after ask critique',
        retryAgent: null,
      })
    }
    agents.push({ name: 'ask', text: ask?.text?.slice?.(0, 80) })
  } else if (mode === 'intake' && brief.openUncertainties?.[0]) {
    ask = {
      agent: 'ask',
      id: brief.openUncertainties[0].id,
      text: brief.openUncertainties[0].suggestedAsk,
      kind: 'open',
      reason: brief.openUncertainties[0].whyItMatters,
      options: [],
    }
    agents.push({ name: 'ask', text: ask.text?.slice?.(0, 80), source: 'uncertainty' })
  }

  // --- Answer + Cite (skip LLM on resolution path — Overview is final_synthesis) ---
  let answerWrap = await runAnswerAgent({
    topicId: classify.topicId,
    matterType: classify.matterType,
    understanding: brief.understanding,
    clientQuestion: brief.clientQuestion,
    latestText,
    snippets: retrieve.snippets,
    skipLlm: useResolutionPath,
  })
  let answerPackage = answerWrap.package
  let cAns = critiqueAnswer({
    latestText,
    topicId: classify.topicId,
    matterType: classify.matterType,
    answerPackage,
    briefUnderstanding: brief.understanding,
  })
  critiques.push({ step: 'answer', ...cAns })

  const answerRetryLimit = mode === 'answer' ? maxAnswerRetries : 1
  while (!cAns.ok && retries.answer < answerRetryLimit && !useResolutionPath) {
    retries.answer += 1
    answerWrap = await runAnswerAgent({
      topicId: classify.topicId,
      matterType: classify.matterType,
      understanding: brief.understanding,
      clientQuestion: brief.clientQuestion,
      latestText,
      snippets: retrieve.snippets,
      critique: cAns.critique,
      skipLlm: useResolutionPath,
    })
    answerPackage = answerWrap.package
    cAns = critiqueAnswer({
      latestText,
      topicId: classify.topicId,
      matterType: classify.matterType,
      answerPackage,
      briefUnderstanding: brief.understanding,
    })
    critiques.push({ step: `answer-retry-${retries.answer}`, ...cAns })
  }

  // Last resort: never emit CRA pack on housing text
  if (
    !cAns.ok &&
    /neighbour|driveway|car\s*port/i.test(latestText) &&
    answerPackage?.matchedTopicId === 'car-reject-failed-repair'
  ) {
    answerWrap = await runAnswerAgent({
      topicId: 'housing-access',
      matterType: 'housing',
      understanding: brief.understanding,
      clientQuestion: brief.clientQuestion,
      latestText,
      snippets: retrieve.snippets,
      critique: 'force housing-access pack',
    })
    answerPackage = answerWrap.package
    cAns = critiqueAnswer({
      latestText,
      topicId: 'housing-access',
      matterType: 'housing',
      answerPackage,
      briefUnderstanding: brief.understanding,
    })
    critiques.push({ step: 'answer-force-housing', ...cAns })
  }

  const cite = runCiteAgent(answerPackage)
  const cCite = critiqueCite({ cite })
  critiques.push({ step: 'cite', ...cCite })
  agents.push({
    name: 'answer',
    pack: answerPackage?.matchedTopicId,
    origin: answerPackage?.origin || 'pack',
    citeOk: cite.ok,
  })

  // --- HelpMatch (free help first → directories → live SRA solicitors) ---
  // When matterFrame is present this is already frame-native. The TS master may
  // still re-run HelpMatch until adversarial+coverage helpMatchAlignment stays
  // ≥ 0.95 with no domain mismatch — then delete the duplicate path.
  const issueSlug = frameSlug || classify.taxonomySlug || taxonomy?.taxonomySlug || null
  let helpMatch = await runHelpMatchAgent({
    topicId: classify.topicId,
    matterType: classify.matterType,
    taxonomySlug: issueSlug,
    matterFrame,
    latestText,
    locationHint: brief.locationHint || session.locationHint || '',
    jurisdiction: brief.jurisdiction || session.jurisdiction || 'Unknown',
  })
  let cHelp = critiqueHelpMatch({
    helpMatch,
    topicId: classify.topicId,
    taxonomySlug: issueSlug,
  })
  critiques.push({ step: 'helpMatch', ...cHelp })
  if (!cHelp.ok) {
    helpMatch = await runHelpMatchAgent({
      topicId: classify.topicId,
      matterType: classify.matterType,
      taxonomySlug: issueSlug,
      matterFrame,
      latestText,
      locationHint: brief.locationHint || session.locationHint || '',
      jurisdiction: brief.jurisdiction || session.jurisdiction || 'Unknown',
      critique: cHelp.critique,
    })
    cHelp = critiqueHelpMatch({
      helpMatch,
      topicId: classify.topicId,
      taxonomySlug: issueSlug,
    })
    critiques.push({ step: 'helpMatch-retry', ...cHelp })
  }
  agents.push({
    name: 'helpMatch',
    free: helpMatch.freeHelp?.length || 0,
    solicitors: helpMatch.solicitors?.length || 0,
    directories: helpMatch.directories?.length || 0,
    sraHits: helpMatch.sra?.hitCount || 0,
    sraReachable: Boolean(helpMatch.sra?.reachable),
    taxonomySlug: helpMatch.taxonomySlug || issueSlug,
  })

  const finalCritique = mergeCritiques([cClass, cAns, cCite, cHelp])
  // Soft: retrieve/ask failures don't fail the whole run if answer+classify+help ok
  const finalOk =
    cClass.ok &&
    cAns.ok &&
    cHelp.ok &&
    (cCite.ok ||
      answerPackage?.matchedTopicId === 'neighbour-driveway-access' ||
      answerPackage?.matchedTopicId === 'vault-synthesized')

  const llmBudget = getLlmBudget()
  const result = {
    runId: id,
    model: model || null,
    mode,
    fixtureId,
    finalOk,
    brief,
    classify,
    taxonomy,
    matterFrame: matterFrame || null,
    matterResolution: matterResolution || null,
    researchPlan: researchPlan || matterResolution?.researchPlan || null,
    skipLegacyLlm: useResolutionPath,
    legacyDetectorChanged,
    timeline,
    retrieve: { snippets: retrieve.snippets, layers: retrieve.layers },
    ask,
    answerPackage,
    cite,
    helpMatch,
    critiques,
    agents,
    retries,
    finalCritique,
    llmTrace: llmBudget
      ? {
          requestId: llmBudget.requestId,
          callsUsed: llmBudget.callsUsed,
          normalMax: llmBudget.normalMax,
          exceptionalMax: llmBudget.exceptionalMax,
          maxCalls: llmBudget.maxCalls,
          hard: llmBudget.hard,
          overNormal: llmBudget.callsUsed > llmBudget.normalMax,
          overExceptional: llmBudget.callsUsed > llmBudget.exceptionalMax,
          records: [...llmBudget.records],
          text: formatLlmTrace(llmBudget),
        }
      : null,
  }

  appendRunLog({
    runId: id,
    ts: new Date().toISOString(),
    fixtureId,
    mode,
    topicId: classify.topicId,
    matterType: classify.matterType,
    packId: answerPackage?.matchedTopicId,
    helpFree: helpMatch.freeHelp?.length || 0,
    helpSolicitors: helpMatch.solicitors?.length || 0,
    finalOk,
    errors: finalCritique.errors,
    retries,
  })

  return result
}
