import type { SessionState, TimelineEvent } from '../types'
import './Timeline.css'

interface Props {
  session: SessionState
  activeId?: string
  onSelect?: (id: string) => void
}

function nodesFor(session: SessionState): TimelineEvent[] {
  const start: TimelineEvent = {
    id: 'start',
    label: session.events[0]?.dateApprox ? `Start · ${session.events[0].dateApprox}` : 'Start',
    kind: 'start',
  }
  const mid = session.events.filter((e) => e.kind === 'event')
  const end: TimelineEvent = {
    id: 'end',
    label: session.goal ? session.goal : 'Goal',
    kind: 'goal',
  }
  return [start, ...mid, end]
}

export function Timeline({ session, activeId, onSelect }: Props) {
  const nodes = nodesFor(session)

  return (
    <header className="timeline" aria-label="Issue timeline">
      <div className="timeline__track">
        {nodes.map((node, i) => (
          <div key={node.id} className="timeline__item">
            {i > 0 && <div className="timeline__segment" aria-hidden />}
            <button
              type="button"
              className={[
                'timeline__node',
                node.kind === 'start' || node.kind === 'goal' ? 'timeline__node--anchor' : '',
                activeId === node.id ? 'timeline__node--active' : '',
                node.kind === 'goal' && session.goal ? 'timeline__node--filled' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => onSelect?.(node.id)}
              title={node.label}
            >
              <span className="timeline__dot" />
              <span className="timeline__label">{node.label}</span>
            </button>
          </div>
        ))}
      </div>
    </header>
  )
}
