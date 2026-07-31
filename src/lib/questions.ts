import type { Prompt, SessionState } from '../types'
import { nextCausationQuestion } from './causation'

export function nextPrompt(session: SessionState): Prompt {
  if (session.rawInputs.length === 0) {
    return {
      id: 'open',
      kind: 'open',
      text: 'Tell me what happened — or what you’re looking for — in your own words.',
      reason: 'Opening account — we sense detail first, then identify causation gaps.',
    }
  }

  if (session.safetyRisk && !session.answeredPromptIds.includes('safety')) {
    return {
      id: 'safety',
      kind: 'closed',
      text: 'You mentioned something that may involve immediate risk. Are you safe right now, or do you need urgent help first?',
      reason: 'Safety overrides causation building.',
      options: [
        { id: 's1', label: 'I am safe for now', value: 'I am safe for now' },
        { id: 's2', label: 'I need urgent help', value: 'I need urgent help right now' },
        { id: 's3', label: 'I am in immediate danger', value: 'I am in immediate danger' },
      ],
    }
  }

  // If matter still unknown after first input, ask closed classifier once — grounded in their words
  if (session.matterType === 'unknown' && !session.answeredPromptIds.includes('matter')) {
    const opener = session.rawInputs[0]?.trim()
    const hook = opener
      ? `You wrote “${opener.length > 64 ? `${opener.slice(0, 63)}…` : opener}”.`
      : 'From your first message,'
    return {
      id: 'matter',
      kind: 'closed',
      text: `${hook} Which of these is it mainly about?`,
      reason: 'Matter type selects the causation model — asked only when sensing cannot classify yet.',
      options: [
        { id: 'm1', label: 'Housing', value: 'This is mainly about housing' },
        { id: 'm2', label: 'Work injury / accident', value: 'This is mainly about a work injury or accident' },
        { id: 'm3', label: 'Immigration / visas', value: 'This is mainly about immigration or visas' },
        { id: 'm4', label: 'Buying or selling a home', value: 'This is about buying or selling a home — conveyancing' },
        { id: 'm5', label: 'Employment / job', value: 'This is mainly about employment or my job' },
        { id: 'm6', label: 'Something else', value: 'This is about something else' },
      ],
    }
  }

  const causationQ = nextCausationQuestion(session)
  if (causationQ) {
    return {
      id: causationQ.id,
      kind: causationQ.kind,
      text: causationQ.text,
      reason: causationQ.reason,
      options: causationQ.options,
    }
  }

  return {
    id: 'complete',
    kind: 'closed',
    text: 'We have enough of the cause story to move forward. Open Notes for your Lawyer, show services, or add anything else.',
    reason: 'Core causation gaps are filled.',
    options: [
      { id: 'x1', label: 'That is everything', value: 'That is everything for now' },
      { id: 'x2', label: 'Add one more detail', value: 'I want to add one more detail about what happened' },
    ],
  }
}
