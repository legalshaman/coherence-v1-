import './ProgressFooter.css'

interface Props {
  progress: number
  serviceConfidence: number
  /** After first submission — show faint Notes button */
  notesVisible: boolean
  /** Intake complete enough for full Notes CTA */
  notesReady: boolean
  onShowServices: () => void
  onShowNotes: () => void
}

export function ProgressFooter({
  progress,
  serviceConfidence,
  notesVisible,
  notesReady,
  onShowServices,
  onShowNotes,
}: Props) {
  const showServices = serviceConfidence >= 0.75

  return (
    <footer className="footer">
      <div className="footer__progress">
        <div className="footer__meta">
          <span>Progress toward next stage</span>
          <span className="footer__pct">{progress}%</span>
        </div>
        <div
          className="footer__track"
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Intake progress"
        >
          <div className="footer__fill" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="footer__actions">
        {notesVisible && (
          <button
            type="button"
            className={[
              'footer__notes',
              notesReady ? 'footer__notes--ready' : 'footer__notes--draft',
            ].join(' ')}
            onClick={onShowNotes}
            aria-label={
              notesReady
                ? 'Notes for your Lawyer — ready'
                : 'Notes for your Lawyer — draft preview'
            }
          >
            Notes for your Lawyer
            {!notesReady && <span className="footer__notes-tag">Draft</span>}
          </button>
        )}

        {showServices && (
          <button type="button" className="footer__services" onClick={onShowServices}>
            Show services
          </button>
        )}
      </div>

      <p className="footer__disclaimer">
        Information and signposting only. Not a solicitor. Not legal advice.
      </p>
    </footer>
  )
}
