import type { SessionState } from '../types'
import { createInitialSession } from './sense'

const KEY = 'coherence-intake-session-v1'

type Stored = {
  session: SessionState
  view: 'intake' | 'services' | 'notes' | 'oslaw'
  savedAt: string
}

function normalizeSession(session: SessionState): SessionState {
  return {
    ...createInitialSession(),
    ...session,
    confirmedSearchQuery: session.confirmedSearchQuery ?? '',
    reformulationOutcome: session.reformulationOutcome ?? 'none',
    styleTranslatedQuery: session.styleTranslatedQuery ?? '',
    searchContextTokens: Array.isArray(session.searchContextTokens) ? session.searchContextTokens : [],
    searchIntent: session.searchIntent ?? 'unknown',
    abPrimaryMetric: session.abPrimaryMetric ?? 'unset',
    confirmedUserRole: session.confirmedUserRole ?? 'unset',
    ukTaxonomyL1: session.ukTaxonomyL1 ?? '',
    ukTaxonomyL2: session.ukTaxonomyL2 ?? '',
    ukTaxonomyPackId: session.ukTaxonomyPackId ?? '',
    ukTaxonomyConfidence: session.ukTaxonomyConfidence ?? 0,
    authorityAnswers: Array.isArray(session.authorityAnswers) ? session.authorityAnswers : [],
    authorityHits: Array.isArray(session.authorityHits) ? session.authorityHits : [],
    authorityAuditOk: session.authorityAuditOk ?? false,
    rawInputs: Array.isArray(session.rawInputs) ? session.rawInputs : [],
    events: Array.isArray(session.events) ? session.events : [],
    parties: Array.isArray(session.parties) ? session.parties : [],
    documents: Array.isArray(session.documents) ? session.documents : [],
    softFlags: Array.isArray(session.softFlags) ? session.softFlags : [],
    answeredPromptIds: Array.isArray(session.answeredPromptIds) ? session.answeredPromptIds : [],
  }
}

export function loadPersisted(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Stored
    if (!data?.session || !Array.isArray(data.session.rawInputs)) return null
    return { ...data, session: normalizeSession(data.session) }
  } catch {
    return null
  }
}

export function savePersisted(session: SessionState, view: 'intake' | 'services' | 'notes' | 'oslaw') {
  try {
    const payload: Stored = { session, view, savedAt: new Date().toISOString() }
    localStorage.setItem(KEY, JSON.stringify(payload))
  } catch {
    // quota / private mode — ignore
  }
}

export function clearPersisted() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}

export function freshSession(): SessionState {
  clearPersisted()
  return createInitialSession()
}
