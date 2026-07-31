import { useMemo, useRef } from 'react'
import type { SessionState } from '../types'
import { briefToPlainText, buildLawyerBrief } from '../lib/brief'
import './LawyerNotes.css'

interface Props {
  session: SessionState
  progress: number
  onBack: () => void
}

export function LawyerNotes({ session, progress, onBack }: Props) {
  const printRef = useRef<HTMLElement>(null)
  const brief = useMemo(() => buildLawyerBrief(session, progress), [session, progress])
  const plain = useMemo(() => briefToPlainText(brief), [brief])

  function downloadPdf() {
    // Browser print → Save as PDF (no extra PDF library)
    window.print()
  }

  function emailNotes() {
    const subject = encodeURIComponent(
      brief.ready ? 'Notes for your Lawyer — Legal Shaman intake' : 'DRAFT Notes for your Lawyer — Legal Shaman',
    )
    const body = encodeURIComponent(plain)
    // mailto has length limits; truncate politely if needed
    const max = 1800
    const clipped = body.length > max ? `${body.slice(0, max)}%0A%0A%5BTruncated — download PDF for full notes%5D` : body
    window.location.href = `mailto:?subject=${subject}&body=${clipped}`
  }

  function copyNotes() {
    void navigator.clipboard?.writeText(plain)
  }

  return (
    <div className="notes">
      <header className="notes__chrome no-print">
        <button type="button" className="notes__back" onClick={onBack}>
          ← Back to timeline
        </button>
        <div className="notes__actions">
          <button type="button" className="notes__btn" onClick={copyNotes}>
            Copy text
          </button>
          <button type="button" className="notes__btn" onClick={emailNotes}>
            Email
          </button>
          <button type="button" className="notes__btn notes__btn--solid" onClick={downloadPdf}>
            Download PDF
          </button>
        </div>
      </header>

      {!brief.ready && (
        <p className="notes__draft-banner no-print" role="status">
          Draft — still gathering information. These notes will strengthen as you answer more prompts.
        </p>
      )}

      <article ref={printRef} className="notes__sheet" aria-label="Notes for your Lawyer">
        <h1 className="notes__title">{brief.title}</h1>
        <p className="notes__meta">
          {new Date(brief.createdAt).toLocaleString('en-GB')}
          {' · '}
          {brief.ready ? 'Ready for review' : 'Draft'}
          {' · '}
          {brief.matterType}
          {' · '}
          {brief.jurisdiction}
        </p>

        <section className="notes__section">
          <h2>Situation summary</h2>
          <p>{brief.situationSummary}</p>
        </section>

        {session.whatHappened && (
          <section className="notes__section">
            <h2>What happened (client narrative)</h2>
            <p>{session.whatHappened}</p>
          </section>
        )}

        {session.howCaused && (
          <section className="notes__section">
            <h2>How it was caused (client account)</h2>
            <p>{session.howCaused}</p>
          </section>
        )}

        <section className="notes__section">
          <h2>Desired outcome</h2>
          <p>{brief.desiredOutcome}</p>
        </section>

        <section className="notes__section">
          <h2>Instructions for the lawyer</h2>
          <p>{brief.instructionsForLawyer}</p>
        </section>

        <section className="notes__section">
          <h2>Timeline</h2>
          {brief.timeline.length === 0 ? (
            <p className="notes__empty">No timeline events captured yet.</p>
          ) : (
            <ol className="notes__timeline">
              {brief.timeline.map((row) => (
                <li key={row.order}>
                  <span className="notes__when">{row.when}</span>
                  <span className="notes__event">{row.event}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        {(brief.parties.length > 0 || brief.documents.length > 0) && (
          <section className="notes__section">
            <h2>People & documents</h2>
            {brief.parties.length > 0 && (
              <p>
                <strong>Parties:</strong> {brief.parties.join('; ')}
              </p>
            )}
            {brief.documents.length > 0 && (
              <p>
                <strong>Documents mentioned:</strong> {brief.documents.join('; ')}
              </p>
            )}
          </section>
        )}

        <p className="notes__disclaimer">{brief.disclaimer}</p>
      </article>
    </div>
  )
}
