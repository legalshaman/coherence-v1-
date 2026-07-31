import { useEffect, useState } from 'react'
import type { SessionState } from '../types'
import {
  isImmigrationSession,
  matchImmigrationKnowledge,
  matchServices,
  matterLabel,
  serviceUrl,
  trialDomainInfo,
  type KnowledgeHit,
} from '../lib/services'
import type { ServiceCard } from '../types'
import './ServicesView.css'

interface Props {
  session: SessionState
  onBack: () => void
}

export function ServicesView({ session, onBack }: Props) {
  const [trial, setTrial] = useState<{ name: string; articleCount: number } | null>(null)
  const [knowledge, setKnowledge] = useState<KnowledgeHit[]>([])
  const [services, setServices] = useState<ServiceCard[]>([])
  const [loading, setLoading] = useState(true)
  const [urls, setUrls] = useState<Record<string, string>>({})

  const isImmigration = isImmigrationSession(session)
  const place = session.locationHint || session.jurisdiction

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void (async () => {
      if (isImmigration) {
        const [hits, info] = await Promise.all([
          matchImmigrationKnowledge(session, 6),
          trialDomainInfo(),
        ])
        if (cancelled) return
        setKnowledge(hits)
        setTrial({ name: info.name, articleCount: info.articleCount })
        setServices([])
      } else {
        const cards = matchServices(session)
        const entries = await Promise.all(
          cards.map(async (c) => [c.id, (await serviceUrl(c.id)) || ''] as const),
        )
        if (cancelled) return
        setKnowledge([])
        setTrial(null)
        setServices(cards)
        setUrls(Object.fromEntries(entries.filter(([, u]) => u)))
      }
      if (!cancelled) setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [session, isImmigration])

  return (
    <div className="services">
      <header className="services__header">
        <button type="button" className="services__back" onClick={onBack}>
          ← Back to timeline
        </button>
        <h1 className="services__title">Matching help</h1>
        <p className="services__sub">
          {matterLabel(session.matterType)}
          {place && place !== 'Unknown' ? ` · ${place}` : ''}
          {session.goal ? ` · Goal: ${session.goal}` : ''}
        </p>
        {isImmigration && trial && (
          <p className="services__trial">
            Phase 1 trial corpus: {trial.name} ({trial.articleCount} GOV.UK articles). Not legal advice —
            verify live pages.
          </p>
        )}
      </header>

      {loading ? (
        <p className="services__blurb">Loading matching guidance…</p>
      ) : knowledge.length > 0 ? (
        <ul className="services__list">
          {knowledge.map((s) => (
            <li key={s.id} className="services__item">
              <div className="services__type">GOV.UK · {s.topic}</div>
              <h2 className="services__name">{s.title}</h2>
              {s.description && <p className="services__blurb">{s.description}</p>}
              {s.sourceUrl && (
                <a className="services__link" href={s.sourceUrl} target="_blank" rel="noreferrer">
                  Open on GOV.UK →
                </a>
              )}
            </li>
          ))}
          <li className="services__item">
            <div className="services__type">Adviser directory</div>
            <h2 className="services__name">Find an immigration adviser</h2>
            <p className="services__blurb">Regulated advisers on GOV.UK — free and paid-for.</p>
            <a
              className="services__link"
              href="https://www.gov.uk/find-an-immigration-adviser"
              target="_blank"
              rel="noreferrer"
            >
              Open on GOV.UK →
            </a>
          </li>
        </ul>
      ) : (
        <ul className="services__list">
          {services.map((s) => {
            const url = urls[s.id]
            return (
              <li key={s.id} className="services__item">
                <div className="services__type">{s.type}</div>
                <h2 className="services__name">{s.title}</h2>
                <p className="services__blurb">{s.blurb}</p>
                {url && (
                  <a className="services__link" href={url} target="_blank" rel="noreferrer">
                    Open link →
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <p className="services__note">
        Signposts only — verify regulation and suitability yourself. Not a recommendation ranking. Not legal
        advice.
      </p>
    </div>
  )
}
