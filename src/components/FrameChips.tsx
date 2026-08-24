import type { LegalFrame } from '../lib/frames'
import './FrameChips.css'

interface Props {
  frames: LegalFrame[]
  confirmedFrameId?: string
  onConfirmFrame?: (frameId: string) => void
}

export function FrameChips({ frames, confirmedFrameId, onConfirmFrame }: Props) {
  if (frames.length === 0) return null

  return (
    <section className="frames" aria-label="Possible legal frames">
      <p className="frames__lead">Possible frames (local fit — not advice)</p>
      <ul className="frames__list">
        {frames.map((f) => {
          const confirmed = confirmedFrameId === f.id
          return (
            <li key={f.id} className={`frames__item${confirmed ? ' frames__item--confirmed' : ''}`}>
              <span className="frames__label">
                {f.label}
                {typeof f.fitScore === 'number' ? (
                  <span className="frames__fit"> · fit {f.fitScore}</span>
                ) : null}
                {confirmed ? <span className="frames__fit"> · confirmed</span> : null}
              </span>
              <span className="frames__why">{f.why}</span>
              {onConfirmFrame ? (
                <button
                  type="button"
                  className="frames__confirm"
                  disabled={confirmed}
                  onClick={() => onConfirmFrame(f.id)}
                >
                  {confirmed ? 'Confirmed' : 'This fits'}
                </button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
