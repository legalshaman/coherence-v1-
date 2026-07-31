import { useEffect, useMemo, useState } from 'react'
import { Timeline } from './components/Timeline'
import { PromptBlock } from './components/PromptBlock'
import { PredictiveOptions } from './components/PredictiveOptions'
import { InputBar } from './components/InputBar'
import { ProgressFooter } from './components/ProgressFooter'
import { ServicesView } from './components/ServicesView'
import { LawyerNotes } from './components/LawyerNotes'
import { createInitialSession, senseDetails } from './lib/sense'
import { nextPrompt } from './lib/questions'
import { predictiveOptions } from './lib/options'
import { computeProgress, computeServiceConfidence } from './lib/slots'
import { isBriefReady } from './lib/brief'
import { enhanceQuestionWithLlm, getLlmStatus } from './lib/llmQuestion'
import type { Party, Prompt, SessionState } from './types'
import './App.css'

type View = 'intake' | 'services' | 'notes'

function uid() {
  return Math.random().toString(36).slice(2, 10)
}

function pushEvent(events: SessionState['events'], label: string, raw?: string) {
  if (events.some((e) => e.label === label)) return events
  return [...events, { id: uid(), label, kind: 'event' as const, rawSpan: raw }]
}

function applyGapAnswer(promptId: string, value: string, next: SessionState): SessionState {
  const v = value.trim()
  const lower = v.toLowerCase()

  switch (promptId) {
    case 'gap_incident_detail':
      return {
        ...next,
        whatHappened: v,
        events: pushEvent(next.events, v.length > 72 ? `${v.slice(0, 69)}…` : v, v),
      }
    case 'gap_mechanism':
      return {
        ...next,
        howCaused: next.howCaused ? `${next.howCaused}; ${v}` : v,
        events: pushEvent(next.events, `Mechanism: ${v.length > 48 ? `${v.slice(0, 45)}…` : v}`, v),
      }
    case 'gap_breach':
    case 'gap_refusal_reason':
      return {
        ...next,
        howCaused: v,
        events: pushEvent(next.events, `Cause: ${v.length > 56 ? `${v.slice(0, 53)}…` : v}`, v),
      }
    case 'gap_responsible': {
      let parties: Party[] = [...next.parties]
      if (/employer/.test(lower) && !parties.some((p) => p.role === 'employer')) {
        parties = [...parties, { label: 'Employer', role: 'employer' }]
      }
      if (/landlord/.test(lower) && !parties.some((p) => p.role === 'landlord')) {
        parties = [...parties, { label: 'Landlord', role: 'landlord' }]
      }
      if (/agent/.test(lower) && !parties.some((p) => /agent/i.test(p.label))) {
        parties = [...parties, { label: 'Letting agent', role: 'agent' }]
      }
      if (/company on site|another company/.test(lower)) {
        parties = [...parties, { label: 'Other company on site', role: 'third_party' }]
      }
      return { ...next, parties, events: pushEvent(next.events, v, v) }
    }
    case 'gap_employer_duty': {
      const parties = [...next.parties]
      if (/employee|agency|temporary/.test(lower) && !parties.some((p) => p.role === 'employer')) {
        parties.push({ label: 'Employer', role: 'employer' })
      }
      return { ...next, parties, events: pushEvent(next.events, `Work status: ${v}`, v) }
    }
    case 'gap_harm':
      return { ...next, events: pushEvent(next.events, `Harm: ${v.length > 56 ? `${v.slice(0, 53)}…` : v}`, v) }
    case 'gap_aftermath':
    case 'gap_housing_trigger':
      return { ...next, events: pushEvent(next.events, v.length > 72 ? `${v.slice(0, 69)}…` : v, v) }
    case 'gap_character':
      return {
        ...next,
        softFlags:
          /yes|raised|character/.test(lower) && !/no, character was not/.test(lower)
            ? Array.from(new Set([...next.softFlags, 'character_concern_raised']))
            : next.softFlags,
      }
    case 'gap_when': {
      const dateApprox =
        v.match(
          /\b((?:19|20)\d{2}|last \w+|this \w+|yesterday|today|earlier)\b/i,
        )?.[0] || v
      if (next.events.length) {
        const events = [...next.events]
        const last = { ...events[events.length - 1], dateApprox: events[events.length - 1].dateApprox || dateApprox }
        events[events.length - 1] = last
        return { ...next, events }
      }
      return next
    }
    case 'gap_where': {
      if (/scotland/.test(lower)) return { ...next, jurisdiction: 'Scotland', locationHint: next.locationHint || 'Scotland' }
      if (/northern/.test(lower))
        return { ...next, jurisdiction: 'NorthernIreland', locationHint: next.locationHint || 'Northern Ireland' }
      if (/wales/.test(lower)) return { ...next, jurisdiction: 'EnglandWales', locationHint: next.locationHint || 'Wales' }
      if (/london/.test(lower)) return { ...next, jurisdiction: 'EnglandWales', locationHint: 'London' }
      if (/england/.test(lower) || lower.length > 2)
        return { ...next, jurisdiction: 'EnglandWales', locationHint: next.locationHint || v }
      return next
    }
    case 'gap_evidence':
    case 'documents': {
      if (/no documents|nothing yet|no papers/i.test(v)) {
        return { ...next, answeredPromptIds: Array.from(new Set([...next.answeredPromptIds, 'documents', 'gap_evidence'])) }
      }
      const docs = [...next.documents]
      if (v && !docs.includes(v)) docs.push(v.length > 60 ? `${v.slice(0, 57)}…` : v)
      return { ...next, documents: docs }
    }
    case 'gap_goal':
      return { ...next, goal: next.goal || v }
    case 'matter': {
      if (/immig|ilr|visa/.test(lower)) return { ...next, matterType: 'immigration' }
      if (/injur|accident|pi/.test(lower)) return { ...next, matterType: 'personal_injury' }
      if (/hous|landlord|rent|evict/.test(lower)) return { ...next, matterType: 'housing' }
      if (/convey|buy|sell|purchase/.test(lower)) return { ...next, matterType: 'conveyancing', mode: 'browse' }
      if (/employ|job/.test(lower)) return { ...next, matterType: 'employment' }
      return { ...next, matterType: 'other' }
    }
    case 'safety':
      return {
        ...next,
        safetyRisk: /urgent|danger|need help/i.test(lower)
          ? true
          : /safe for now/i.test(lower)
            ? false
            : next.safetyRisk,
      }
    default:
      return next
  }
}

export default function App() {
  const [session, setSession] = useState<SessionState>(() => createInitialSession())
  const [view, setView] = useState<View>('intake')
  const [selectedNode, setSelectedNode] = useState<string | undefined>()
  const [llmConfigured, setLlmConfigured] = useState(false)
  const [llmBusy, setLlmBusy] = useState(false)

  const heuristicPrompt = useMemo(() => nextPrompt(session), [session])
  const [prompt, setPrompt] = useState<Prompt>(heuristicPrompt)

  // Stable key so we only re-sharpen when the question turn changes
  const turnKey = `${heuristicPrompt.id}|${session.answeredPromptIds.length}|${session.rawInputs.length}`

  useEffect(() => {
    void getLlmStatus().then((s) => setLlmConfigured(s.configured))
  }, [])

  // Instant heuristic question, then optional OpenRouter rewrite (once per turn)
  useEffect(() => {
    setPrompt(heuristicPrompt)
    if (heuristicPrompt.id === 'open' || session.rawInputs.length === 0) {
      setLlmBusy(false)
      return
    }

    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLlmBusy(true)
      void enhanceQuestionWithLlm(session, heuristicPrompt, controller.signal)
        .then((enhanced) => {
          if (enhanced && !controller.signal.aborted) setPrompt(enhanced)
        })
        .finally(() => {
          if (!controller.signal.aborted) setLlmBusy(false)
        })
    }, 120)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
    // turnKey scopes OpenRouter calls; session/heuristic read from this turn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey])

  const options = useMemo(() => {
    if (session.rawInputs.length === 0) return []
    return predictiveOptions(prompt, session)
  }, [prompt, session])
  const progress = useMemo(() => computeProgress(session), [session])
  const serviceConfidence = useMemo(() => computeServiceConfidence(session), [session])
  const notesVisible = session.rawInputs.length > 0
  const notesReady = isBriefReady(session, progress)

  function handleAnswer(value: string) {
    setSession((prev) => {
      let next = senseDetails(value, prev)
      next = applyGapAnswer(prompt.id, value, next)
      if (prompt.id === 'goal' || prompt.id === 'gap_goal') {
        next = { ...next, goal: next.goal || value.trim() }
      }
      next = {
        ...next,
        answeredPromptIds: Array.from(new Set([...next.answeredPromptIds, prompt.id])),
      }
      return next
    })
  }

  if (view === 'services') {
    return <ServicesView session={session} onBack={() => setView('intake')} />
  }

  if (view === 'notes') {
    return <LawyerNotes session={session} progress={progress} onBack={() => setView('intake')} />
  }

  return (
    <div className="shell">
      <div className="shell__brand">
        <span className="shell__mark">Legal Shaman</span>
        <span className="shell__product">
          Coherence · Intake
          {llmConfigured ? (llmBusy ? ' · sharpening…' : ' · OpenRouter') : ''}
        </span>
      </div>

      <Timeline session={session} activeId={selectedNode} onSelect={setSelectedNode} />

      <main className="shell__main">
        <PromptBlock text={prompt.text} kind={prompt.kind} reason={prompt.reason} />
        <PredictiveOptions options={options} onSelect={handleAnswer} kind={prompt.kind} />
        <InputBar onSubmit={handleAnswer} />
      </main>

      <ProgressFooter
        progress={progress}
        serviceConfidence={serviceConfidence}
        notesVisible={notesVisible}
        notesReady={notesReady}
        onShowServices={() => setView('services')}
        onShowNotes={() => setView('notes')}
      />
    </div>
  )
}
