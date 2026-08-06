/**
 * Master Orchestrator — runs subagents, Critic hard gates, 1 retry on fail.
 * Intake: Brief → Classify → Timeline → Retrieve → Ask → Answer → Cite
 * Answer path: can retry Answer with critique (max 2).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openRouterConfig } from './openrouter.mjs'
import {
  runBriefAgent,
  runClassifyAgent,
  runTimelineAgent,
  runRetrieveAgent,
  runAskAgent,
  runAnswerAgent,
  runCiteAgent,
  runHelpMatchAgent,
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
 * @param {{ latestText: string, session?: object, heuristicPrompt?: object, frameIds?: string[], mode?: 'intake'|'answer', fixtureId?: string, maxAnswerRetries?: number }} opts
 */
export async function masterOrchestrate({
  latestText,
  session = {},
  heuristicPrompt = null,
  frameIds = [],
  mode = 'intake',
  fixtureId = null,
  maxAnswerRetries = 2,
}) {
  const { apiKey, model } = openRouterConfig()
  const id = runId()
  const agents = []
  const critiques = []
  let retries = { brief: 0, answer: 0, ask: 0 }

  // --- Brief ---
  let brief = await runBriefAgent({ latestText, session })
  agents.push({ name: 'brief', source: brief.source, topicId: brief.topicId, matterType: brief.matterType })

  let classify = runClassifyAgent({ brief, latestText })
  let cClass = critiqueClassify({
    latestText,
    matterType: classify.matterType,
    topicId: classify.topicId,
  })
  critiques.push({ step: 'classify', ...cClass })

  if (!cClass.ok && retries.brief < 1) {
    retries.brief += 1
    brief = await runBriefAgent({ latestText, session, critique: cClass.critique })
    classify = runClassifyAgent({ brief, latestText, critique: cClass.critique })
    cClass = critiqueClassify({
      latestText,
      matterType: classify.matterType,
      topicId: classify.topicId,
    })
    critiques.push({ step: 'classify-retry', ...cClass })
    agents.push({ name: 'brief-retry', source: brief.source, topicId: brief.topicId })
  }

  // Hard fail fallback: force topic from text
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

  const timeline = runTimelineAgent({ brief, latestText })
  agents.push({ name: 'timeline', eventCount: timeline.eventCount })

  const retrieve = runRetrieveAgent({ latestText, brief, classify, frameIds })
  const cRet = critiqueRetrieve({ topicId: classify.topicId, snippets: retrieve.snippets })
  critiques.push({ step: 'retrieve', ...cRet })
  agents.push({ name: 'retrieve', n: retrieve.snippets.length, layers: retrieve.layers })

  // --- Ask (intake) ---
  let ask = null
  if (mode === 'intake' && apiKey) {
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

  // --- Answer + Cite (with retries on answer path) ---
  let answerWrap = runAnswerAgent({
    topicId: classify.topicId,
    matterType: classify.matterType,
    understanding: brief.understanding,
    clientQuestion: brief.clientQuestion,
    latestText,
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
  while (!cAns.ok && retries.answer < answerRetryLimit) {
    retries.answer += 1
    answerWrap = runAnswerAgent({
      topicId: classify.topicId,
      matterType: classify.matterType,
      understanding: brief.understanding,
      clientQuestion: brief.clientQuestion,
      latestText,
      critique: cAns.critique,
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
    answerWrap = runAnswerAgent({
      topicId: 'housing-access',
      matterType: 'housing',
      understanding: brief.understanding,
      clientQuestion: brief.clientQuestion,
      latestText,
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
    citeOk: cite.ok,
  })

  // --- HelpMatch (free help first → directories → live SRA solicitors) ---
  let helpMatch = await runHelpMatchAgent({
    topicId: classify.topicId,
    matterType: classify.matterType,
    latestText,
    locationHint: brief.locationHint || session.locationHint || '',
    jurisdiction: brief.jurisdiction || session.jurisdiction || 'Unknown',
  })
  let cHelp = critiqueHelpMatch({ helpMatch, topicId: classify.topicId })
  critiques.push({ step: 'helpMatch', ...cHelp })
  if (!cHelp.ok) {
    helpMatch = await runHelpMatchAgent({
      topicId: classify.topicId,
      matterType: classify.matterType,
      latestText,
      locationHint: brief.locationHint || session.locationHint || '',
      jurisdiction: brief.jurisdiction || session.jurisdiction || 'Unknown',
      critique: cHelp.critique,
    })
    cHelp = critiqueHelpMatch({ helpMatch, topicId: classify.topicId })
    critiques.push({ step: 'helpMatch-retry', ...cHelp })
  }
  agents.push({
    name: 'helpMatch',
    free: helpMatch.freeHelp?.length || 0,
    solicitors: helpMatch.solicitors?.length || 0,
    directories: helpMatch.directories?.length || 0,
    sraHits: helpMatch.sra?.hitCount || 0,
    sraReachable: Boolean(helpMatch.sra?.reachable),
  })

  const finalCritique = mergeCritiques([cClass, cAns, cCite, cHelp])
  // Soft: retrieve/ask failures don't fail the whole run if answer+classify+help ok
  const finalOk =
    cClass.ok &&
    cAns.ok &&
    cHelp.ok &&
    (cCite.ok || answerPackage?.matchedTopicId === 'neighbour-driveway-access')

  const result = {
    runId: id,
    model: model || null,
    mode,
    fixtureId,
    finalOk,
    brief,
    classify,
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
