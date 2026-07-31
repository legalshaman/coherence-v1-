import type { SessionState } from '../types'
import { matterLabel } from './services'
import { missingSlots } from './slots'

export interface LawyerBrief {
  ready: boolean
  title: string
  createdAt: string
  situationSummary: string
  instructionsForLawyer: string
  desiredOutcome: string
  timeline: { order: number; when: string; event: string }[]
  parties: string[]
  documents: string[]
  jurisdiction: string
  matterType: string
  softFlags: string[]
  openGaps: string[]
  disclaimer: string
}

function jurisdictionLabel(session: SessionState): string {
  const map = {
    EnglandWales: 'England & Wales',
    Scotland: 'Scotland',
    NorthernIreland: 'Northern Ireland',
    Unknown: 'Unknown',
  } as const
  const base = map[session.jurisdiction]
  return session.locationHint ? `${base} (${session.locationHint})` : base
}

export function isBriefReady(session: SessionState, progress: number): boolean {
  if (session.rawInputs.length === 0) return false
  if (progress >= 85) return true
  return missingSlots(session).length === 0
}

export function buildLawyerBrief(session: SessionState, progress: number): LawyerBrief {
  const ready = isBriefReady(session, progress)
  const timeline = session.events.map((e, i) => ({
    order: i + 1,
    when: e.dateApprox || 'Date not given',
    event: e.label,
  }))

  const situationParts: string[] = []
  if (session.matterType !== 'unknown') {
    situationParts.push(`This appears to concern ${matterLabel(session.matterType).toLowerCase()}.`)
  }
  if (session.whatHappened) {
    situationParts.push(`What happened (client narrative): ${session.whatHappened}`)
  } else if (session.events.length) {
    situationParts.push(
      `Key events reported: ${session.events.map((e) => e.label).join('; ')}.`,
    )
  } else if (session.rawInputs[0]) {
    situationParts.push(`Client’s opening account: “${session.rawInputs[0]}”.`)
  }
  if (session.howCaused) {
    situationParts.push(`How the client says it was caused: ${session.howCaused}`)
  }
  if (session.parties.length) {
    situationParts.push(
      `People / bodies mentioned: ${session.parties.map((p) => p.label).join(', ')}.`,
    )
  }
  if (session.softFlags.includes('character_concern_raised')) {
    situationParts.push(
      'Client raised a character / suitability concern (client-stated — not a finding).',
    )
  }
  if (session.safetyRisk) {
    situationParts.push('Safety / urgency flag was raised during intake — check urgently.')
  }

  const gaps = missingSlots(session).map((s) => s.label)
  const instructions: string[] = [
    'Please treat this as a triage handoff note generated from client intake — not advice and not a complete file.',
    'Orient on the timeline and desired outcome first; confirm facts with the client.',
  ]
  if (gaps.length) {
    instructions.push(`Still incomplete or unclear: ${gaps.join(', ')}.`)
  } else {
    instructions.push('Core intake slots appear filled enough for an initial solicitor review.')
  }
  if (session.documents.length) {
    instructions.push(
      `Ask the client for: ${session.documents.join(', ')} (mentioned or implied in intake).`,
    )
  } else {
    instructions.push('Ask what documents exist (letters, contracts, messages, medical notes).')
  }
  instructions.push(
    `Jurisdiction indicated: ${jurisdictionLabel(session)}. Verify before advising on nation-specific rules.`,
  )

  return {
    ready,
    title: 'Notes for your Lawyer',
    createdAt: new Date().toISOString(),
    situationSummary: situationParts.join(' ') || 'Insufficient detail captured yet.',
    instructionsForLawyer: instructions.join(' '),
    desiredOutcome: session.goal || 'Not yet stated by the client.',
    timeline,
    parties: session.parties.map((p) => (p.role ? `${p.label} (${p.role})` : p.label)),
    documents: session.documents,
    jurisdiction: jurisdictionLabel(session),
    matterType: matterLabel(session.matterType),
    softFlags: session.softFlags,
    openGaps: gaps,
    disclaimer:
      'Information and signposting only. Not a solicitor. Not legal advice. Generated for triage / handoff.',
  }
}

export function briefToPlainText(brief: LawyerBrief): string {
  const lines: string[] = [
    brief.title.toUpperCase(),
    `Created: ${new Date(brief.createdAt).toLocaleString('en-GB')}`,
    brief.ready ? 'Status: Ready for lawyer review' : 'Status: DRAFT — still gathering information',
    '',
    '— SITUATION SUMMARY —',
    brief.situationSummary,
    '',
    '— DESIRED OUTCOME —',
    brief.desiredOutcome,
    '',
    '— INSTRUCTIONS FOR THE LAWYER —',
    brief.instructionsForLawyer,
    '',
    '— TIMELINE —',
  ]

  if (brief.timeline.length === 0) {
    lines.push('(No timeline events captured yet.)')
  } else {
    for (const row of brief.timeline) {
      lines.push(`${row.order}. [${row.when}] ${row.event}`)
    }
  }

  lines.push('', '— DETAILS —')
  lines.push(`Matter type: ${brief.matterType}`)
  lines.push(`Jurisdiction: ${brief.jurisdiction}`)
  if (brief.parties.length) lines.push(`Parties: ${brief.parties.join('; ')}`)
  if (brief.documents.length) lines.push(`Documents mentioned: ${brief.documents.join('; ')}`)
  if (brief.openGaps.length) lines.push(`Open gaps: ${brief.openGaps.join('; ')}`)
  lines.push('', brief.disclaimer)
  return lines.join('\n')
}
