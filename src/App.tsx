import { useEffect, useMemo, useState } from 'react'
import { Timeline } from './components/Timeline'
import { PromptBlock } from './components/PromptBlock'
import { PredictiveOptions } from './components/PredictiveOptions'
import { InputBar } from './components/InputBar'
import { ProgressFooter } from './components/ProgressFooter'
import { ServicesView } from './components/ServicesView'
import { LawyerNotes } from './components/LawyerNotes'
import { LawyerLogin } from './components/LawyerLogin'
import { LawyerPortal } from './components/LawyerPortal'
import { ModeFork } from './components/ModeFork'
import { FrameChips } from './components/FrameChips'
import { ClosingNextSteps } from './components/ClosingNextSteps'
import { ReformulationGate, type SearchDestination } from './components/ReformulationGate'
import { logSearchEvent } from './lib/searchAnalytics'
import { OslawView } from './components/OslawView'
import { SraOrganisationView } from './components/SraOrganisationView'
import { createInitialSession, senseDetails } from './lib/sense'
import { summariseToLabel } from './lib/timelineExtract'
import { matterClassifierPrompt, nextPrompt } from './lib/questions'
import { predictiveOptions } from './lib/options'
import { computeProgress, computeServiceConfidence } from './lib/slots'
import { isBriefReady } from './lib/brief'
import { enhanceQuestionWithLlm, getLlmStatus } from './lib/llmQuestion'
import { proposeCoherentFrames } from './lib/frames'
import { buildSearchContextProfile } from './lib/searchContext'
import { styleTranslateForRetrieval } from './lib/styleTranslation'
import { clearPersisted, loadPersisted, savePersisted } from './lib/persist'
import { loadLawyerSession, type LawyerSession } from './lib/lawyerAuth'
import type { Mode, Party, Prompt, SessionState, TimelineEvent } from './types'
import './App.css'

type View = 'intake' | 'services' | 'notes' | 'oslaw' | 'lawyer-login' | 'lawyer-portal' | 'sra-org'

function uid() {
  return Math.random().toString(36).slice(2, 10)
}

function pushEvent(events: SessionState['events'], label: string, raw?: string) {
  if (events.some((e) => e.label === label)) return events
  return [...events, { id: uid(), label, kind: 'event' as const, rawSpan: raw }]
}

/** Narrative prompts: timeline events come from senseDetails() — only set story fields here. */
function applyNarrativeAnswer(value: string, next: SessionState): SessionState {
  const v = value.trim()
  return {
    ...next,
    whatHappened: next.whatHappened ? `${next.whatHappened} ${v}` : v,
  }
}

function applyGapAnswer(promptId: string, value: string, next: SessionState): SessionState {
  const v = value.trim()
  const lower = v.toLowerCase()

  switch (promptId) {
    case 'gap_incident_detail':
      return applyNarrativeAnswer(v, next)
    case 'gap_mechanism':
      return {
        ...next,
        howCaused: next.howCaused ? `${next.howCaused}; ${v}` : v,
        events: pushEvent(next.events, `Mechanism: ${summariseToLabel(v, 56)}`, v),
      }
    case 'gap_breach':
    case 'gap_refusal_reason':
      return {
        ...next,
        howCaused: v,
        events: pushEvent(next.events, `Cause: ${summariseToLabel(v, 60)}`, v),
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
      return { ...next, events: pushEvent(next.events, `Harm: ${summariseToLabel(v, 60)}`, v) }
    case 'gap_aftermath':
    case 'gap_housing_trigger':
      return next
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
      if (v && !docs.includes(v)) docs.push(summariseToLabel(v, 64))
      return { ...next, documents: docs }
    }
    case 'gap_goal':
      return { ...next, goal: next.goal || v }
    case 'constraint_goal':
      return { ...next, goal: next.goal || v }
    case 'constraint_jurisdiction': {
      if (/scotland/.test(lower)) return { ...next, jurisdiction: 'Scotland', locationHint: next.locationHint || 'Scotland' }
      if (/northern/.test(lower))
        return { ...next, jurisdiction: 'NorthernIreland', locationHint: next.locationHint || 'Northern Ireland' }
      if (/wales/.test(lower)) return { ...next, jurisdiction: 'EnglandWales', locationHint: next.locationHint || 'Wales' }
      if (/england|london|manchester|birmingham/.test(lower) || lower.length > 2)
        return { ...next, jurisdiction: 'EnglandWales', locationHint: next.locationHint || v }
      return next
    }
    case 'constraint_timeline_thin':
      return applyNarrativeAnswer(v, next)
    case 'constraint_decision_date':
      return {
        ...next,
        events: pushEvent(next.events, `Decision timing: ${summariseToLabel(v, 56)}`, v),
      }
    case 'constraint_decision_letter':
      return {
        ...next,
        documents: next.documents.includes(v) ? next.documents : [...next.documents, summariseToLabel(v, 64)],
      }
    case 'constraint_leave_status':
    case 'constraint_family_link':
    case 'constraint_protection_basis':
    case 'constraint_removal_when':
    case 'constraint_character_detail':
      return {
        ...next,
        events: pushEvent(next.events, summariseToLabel(v), v),
      }
    case 'matter':
    case 'matter_for_services': {
      if (/immig|ilr|visa/.test(lower)) return { ...next, matterType: 'immigration' }
      if (/injur|accident|pi/.test(lower)) return { ...next, matterType: 'personal_injury' }
      if (/hous|landlord|rent|evict|neighbour|neighbor/.test(lower)) return { ...next, matterType: 'housing' }
      if (/convey|buy|sell|purchase|home/.test(lower) && /convey|home|flat|house/.test(lower))
        return { ...next, matterType: 'conveyancing', mode: 'browse' }
      if (/employ|job|workplace|holiday|manager|shift/.test(lower)) return { ...next, matterType: 'employment' }
      if (/debt|bailiff|ccj/.test(lower)) return { ...next, matterType: 'debt' }
      if (/insur|medical funding|ticket|festival|refund|trader|consumer|disability|access|wheelchair/.test(lower))
        return { ...next, matterType: 'consumer' }
      if (/family|child|divorce|domestic/.test(lower)) return { ...next, matterType: 'family' }
      if (/crime|police|arrest/.test(lower)) return { ...next, matterType: 'crime' }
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

function initialFromStorage(): { session: SessionState; view: View } {
  const stored = loadPersisted()
  if (stored) {
    // Never restore into solicitor surfaces from client persistence
    const view =
      stored.view === 'services' || stored.view === 'notes' || stored.view === 'oslaw'
        ? stored.view
        : 'intake'
    return { session: stored.session, view }
  }
  return { session: createInitialSession(), view: 'intake' }
}

export default function App() {
  const boot = useMemo(() => initialFromStorage(), [])
  const [session, setSession] = useState<SessionState>(boot.session)
  const [view, setView] = useState<View>(boot.view)
  const [selectedNode, setSelectedNode] = useState<string | undefined>()
  const [llmConfigured, setLlmConfigured] = useState(false)
  const [llmBusy, setLlmBusy] = useState(false)
  const [addingDetail, setAddingDetail] = useState(false)
  const [notesAutoDownload, setNotesAutoDownload] = useState(false)
  const [lawyer, setLawyer] = useState<LawyerSession | null>(() => loadLawyerSession())
  const [selectedSraId, setSelectedSraId] = useState<string | null>(null)
  const [pendingSearch, setPendingSearch] = useState<SearchDestination | null>(null)
  const [resumeSearchAfterMatter, setResumeSearchAfterMatter] = useState<SearchDestination | null>(null)
  const [enrichingSearch, setEnrichingSearch] = useState(false)
  const [confirmedFrameId, setConfirmedFrameId] = useState<string | undefined>()

  const heuristicPrompt = useMemo(() => nextPrompt(session), [session])
  const [prompt, setPrompt] = useState<Prompt>(heuristicPrompt)
  const turnKey = `${heuristicPrompt.id}|${session.answeredPromptIds.length}|${session.rawInputs.length}`

  useEffect(() => {
    void getLlmStatus().then((s) => setLlmConfigured(s.configured))
  }, [])

  useEffect(() => {
    if (view === 'lawyer-login' || view === 'lawyer-portal') return
    const persistView =
      view === 'sra-org' ? 'services' : view
    savePersisted(session, persistView)
  }, [session, view])

  useEffect(() => {
    setPrompt(heuristicPrompt)
    if (
      heuristicPrompt.id === 'open' ||
      heuristicPrompt.id === 'complete' ||
      session.rawInputs.length === 0
    ) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey])

  // When intake returns to questioning, leave the closing "add detail" mode
  useEffect(() => {
    if (heuristicPrompt.id !== 'complete') setAddingDetail(false)
  }, [heuristicPrompt.id])

  const options = useMemo(() => {
    if (session.rawInputs.length === 0) return []
    return predictiveOptions(prompt, session)
  }, [prompt, session])
  const progress = useMemo(() => computeProgress(session), [session])
  const serviceConfidence = useMemo(() => computeServiceConfidence(session), [session])
  const frames = useMemo(() => {
    if (session.matterType === 'unknown' || session.rawInputs.length === 0) return []
    // Phase 3 local fit (story-only here; wiki enrich happens in notes/services)
    return proposeCoherentFrames(session, 3)
  }, [session])
  const notesVisible = session.rawInputs.length > 0 || session.mode === 'dispute'
  const notesReady = isBriefReady(session, progress)
  const showModeFork = !session.answeredPromptIds.includes('mode_fork') && session.rawInputs.length === 0
  const closing = prompt.id === 'complete' && !addingDetail
  const servicesReady = serviceConfidence >= 0.75

  function handleAnswer(value: string) {
    setAddingDetail(false)
    const answeredId = prompt.id
    let next = senseDetails(value, session)
    next = applyGapAnswer(answeredId, value, next)
    if (answeredId === 'goal' || answeredId === 'gap_goal' || answeredId === 'constraint_goal') {
      next = { ...next, goal: next.goal || value.trim() }
    }
    next = {
      ...next,
      answeredPromptIds: Array.from(new Set([...next.answeredPromptIds, answeredId])),
    }
    setSession(next)
    setPrompt(nextPrompt(next))

    if (
      (answeredId === 'matter' || answeredId === 'matter_for_services') &&
      resumeSearchAfterMatter
    ) {
      const dest = resumeSearchAfterMatter
      setResumeSearchAfterMatter(null)
      if (next.matterType !== 'unknown') {
        if (next.reformulationOutcome === 'none' && next.rawInputs.length > 0) {
          setPendingSearch(dest)
        } else {
          setPendingSearch(null)
          setView(dest)
        }
      }
    }
  }

  function openNotes(download = false) {
    setNotesAutoDownload(download)
    setPendingSearch(null)
    setView('notes')
  }

  function requestSearch(destination: SearchDestination) {
    if (
      session.matterType === 'unknown' &&
      !session.answeredPromptIds.includes('matter_for_services')
    ) {
      setResumeSearchAfterMatter(destination)
      setPendingSearch(null)
      setView('intake')
      setPrompt(
        session.answeredPromptIds.includes('matter')
          ? matterClassifierPrompt(session, 'matter_for_services')
          : matterClassifierPrompt(session, 'matter'),
      )
      return
    }
    if (session.reformulationOutcome === 'none' && session.rawInputs.length > 0) {
      setPendingSearch(destination)
      return
    }
    setPendingSearch(null)
    setView(destination)
  }

  async function confirmSearchQuery(query: string, outcome: SessionState['reformulationOutcome']) {
    const destination = pendingSearch || 'services'
    setEnrichingSearch(true)
    try {
      let next: SessionState = {
        ...session,
        confirmedSearchQuery: query,
        reformulationOutcome: outcome,
      }
      const profile = buildSearchContextProfile(next)
      const style = await styleTranslateForRetrieval(next, profile)
      next = {
        ...next,
        styleTranslatedQuery: style.retrieval,
        searchContextTokens: profile.tokens,
        searchIntent: profile.intent,
        abPrimaryMetric: profile.abPrimaryMetric,
      }
      setSession(next)
      setPendingSearch(null)
      setView(destination)
    } finally {
      setEnrichingSearch(false)
    }
  }

  function chooseMode(mode: Mode) {
    setSession((prev) => {
      const next = {
        ...prev,
        mode,
        answeredPromptIds: Array.from(new Set([...prev.answeredPromptIds, 'mode_fork'])),
      }
      setPrompt(nextPrompt(next))
      return next
    })
  }

  function updateEvent(id: string, patch: Partial<Pick<TimelineEvent, 'label' | 'dateApprox'>>) {
    setSession((prev) => ({
      ...prev,
      events: prev.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    }))
  }

  function deleteEvent(id: string) {
    setSession((prev) => ({ ...prev, events: prev.events.filter((e) => e.id !== id) }))
    setSelectedNode(undefined)
  }

  function moveEvent(id: string, dir: -1 | 1) {
    setSession((prev) => {
      const idx = prev.events.findIndex((e) => e.id === id)
      if (idx < 0) return prev
      const nextIdx = idx + dir
      if (nextIdx < 0 || nextIdx >= prev.events.length) return prev
      const events = [...prev.events]
      const [item] = events.splice(idx, 1)
      events.splice(nextIdx, 0, item)
      return { ...prev, events }
    })
  }

  function restart() {
    clearPersisted()
    const fresh = createInitialSession()
    setSession(fresh)
    setView('intake')
    setSelectedNode(undefined)
    setPendingSearch(null)
    setPrompt(nextPrompt(fresh))
    setLlmBusy(false)
  }

  if (view === 'sra-org' && selectedSraId) {
    return (
      <SraOrganisationView
        sraId={selectedSraId}
        onBack={() => setView('services')}
      />
    )
  }

  if (view === 'services') {
    return (
      <ServicesView
        session={session}
        frames={frames}
        onBack={() => setView('intake')}
        onOpenSraFirm={(sraId) => {
          setSelectedSraId(sraId)
          setView('sra-org')
        }}
      />
    )
  }

  if (view === 'oslaw') {
    return (
      <OslawView
        session={session}
        frames={frames}
        onBack={() => setView('intake')}
        onFindHelp={() => requestSearch('services')}
      />
    )
  }

  if (view === 'notes') {
    return (
      <LawyerNotes
        session={session}
        progress={progress}
        frames={frames}
        autoDownload={notesAutoDownload}
        audience="client"
        onBack={() => {
          setNotesAutoDownload(false)
          setView('intake')
        }}
      />
    )
  }

  if (view === 'lawyer-login') {
    return (
      <LawyerLogin
        onSignedIn={(s) => {
          setLawyer(s)
          setView('lawyer-portal')
        }}
        onBackToClient={() => setView('intake')}
      />
    )
  }

  if (view === 'lawyer-portal') {
    if (!lawyer) {
      return (
        <LawyerLogin
          onSignedIn={(s) => {
            setLawyer(s)
            setView('lawyer-portal')
          }}
          onBackToClient={() => setView('intake')}
        />
      )
    }
    return (
      <LawyerPortal
        lawyer={lawyer}
        liveSession={session}
        liveProgress={progress}
        liveFrames={frames}
        onSignedOut={() => {
          setLawyer(null)
          setView('lawyer-login')
        }}
        onBackToClient={() => setView('intake')}
      />
    )
  }

  return (
    <div className="shell">
      <div className="shell__brand">
        <span className="shell__mark">Legal Shaman</span>
        <span className="shell__product">
          Coherence · Intake
          {llmConfigured ? (llmBusy || enrichingSearch ? ' · sharpening…' : ' · OpenRouter') : ''}
          {session.rawInputs.length > 0 || session.answeredPromptIds.includes('mode_fork') ? (
            <>
              {' · '}
              <button type="button" className="shell__restart" onClick={restart}>
                Restart
              </button>
            </>
          ) : null}
          {' · '}
          <button
            type="button"
            className="shell__solicitor"
            onClick={() => setView(lawyer ? 'lawyer-portal' : 'lawyer-login')}
          >
            Solicitor login
          </button>
        </span>
      </div>

      <Timeline
        session={session}
        activeId={selectedNode}
        onSelect={setSelectedNode}
        onUpdateEvent={updateEvent}
        onDeleteEvent={deleteEvent}
        onMoveEvent={moveEvent}
        onUpdateGoal={(goal) => setSession((prev) => ({ ...prev, goal }))}
      />

      <FrameChips
        frames={frames}
        confirmedFrameId={confirmedFrameId}
        onConfirmFrame={(frameId) => {
          setConfirmedFrameId(frameId)
          logSearchEvent(session, {
            view: 'intake',
            type: 'frame_confirm',
            frameId,
          })
        }}
      />

      {showModeFork && <ModeFork onChoose={chooseMode} />}

      <main className="shell__main">
        {pendingSearch ? (
          <ReformulationGate
            session={session}
            destination={pendingSearch}
            llmConfigured={llmConfigured}
            onConfirm={(query) => {
              void confirmSearchQuery(query, 'confirmed')
            }}
            onUseOriginal={() => {
              const original =
                session.rawInputs.find((r) => r.trim().length >= 8)?.trim() ||
                session.whatHappened.trim() ||
                ''
              void confirmSearchQuery(original, 'skipped')
            }}
            onCancel={() => setPendingSearch(null)}
            onDownloadNotes={() => {
              setSession((prev) => ({ ...prev, reformulationOutcome: 'refused' }))
              openNotes(true)
            }}
            onConfirmRole={(role) => {
              setSession((prev) => ({ ...prev, confirmedUserRole: role }))
            }}
            onAuthorityResolved={(next) => {
              setSession(next)
            }}
          />
        ) : closing ? (
          <ClosingNextSteps
            servicesReady={servicesReady}
            preferOslaw={session.mode === 'research'}
            onOslaw={() => requestSearch('oslaw')}
            onFindHelp={() => requestSearch('services')}
            onDownloadNotes={() => openNotes(true)}
            onAddDetail={() => setAddingDetail(true)}
          />
        ) : (
          <>
            <PromptBlock
              text={
                addingDetail
                  ? 'What else should we add to your timeline or notes?'
                  : prompt.text
              }
              kind={addingDetail ? 'open' : prompt.kind}
              reason={
                addingDetail
                  ? 'Optional — then we’ll bring you back to the next-step choices.'
                  : prompt.reason
              }
            />
            {!addingDetail && (
              <PredictiveOptions options={options} onSelect={handleAnswer} kind={prompt.kind} />
            )}
            <InputBar onSubmit={handleAnswer} />
          </>
        )}
      </main>

      <ProgressFooter
        progress={progress}
        serviceConfidence={serviceConfidence}
        notesVisible={notesVisible}
        notesReady={notesReady}
        closing={closing || prompt.id === 'complete'}
        onShowServices={() => requestSearch('services')}
        onShowNotes={() => openNotes(false)}
      />
    </div>
  )
}
