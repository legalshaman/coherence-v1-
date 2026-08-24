import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionState } from '../types'
import type { LegalFrame } from '../lib/frames'
import { matchOslawCourse, type OslawCourse } from '../lib/wiki'
import { enhanceRightsSummaryWithLlm } from '../lib/oslawSummary'
import type { RightsSummary } from '../lib/oslawRights'
import { buildAnswerPackage, type AnswerPackage } from '../lib/answerPackage'
import { runOslawPreflight, type PreflightIssue } from '../lib/oslawPreflight'
import { logSearchEvent } from '../lib/searchAnalytics'
import './OslawView.css'

interface Props {
  session: SessionState
  frames?: LegalFrame[]
  onBack: () => void
  onFindHelp: () => void
}

function AnswerPackBlock({
  pack,
  onClickResult,
}: {
  pack: AnswerPackage
  onClickResult?: (id: string, step?: boolean) => void
}) {
  return (
    <section className="oslaw__answer-pack" aria-label="Structured recommendation">
      <h2 className="oslaw__rights-title">Answer</h2>
      <p className="oslaw__rights-overview">{pack.answerOverview}</p>
      {!pack.citation.ok && (
        <p className="oslaw__citation-fail">
          Citation check failed — hiding unverified bullets. Issues:{' '}
          {pack.citation.issues.map((i) => i.code).join(', ')}
        </p>
      )}
      {pack.citation.ok && (
        <ul className="oslaw__rights-list">
          {pack.bullets.map((b, i) => (
            <li key={`${i}-${b.sourceUrl}`}>
              <span>{b.text}</span>
              <a
                className="oslaw__rights-cite"
                href={b.sourceUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() => onClickResult?.(b.sourceUrl, true)}
              >
                {b.sourceTitle} →
              </a>
            </li>
          ))}
        </ul>
      )}

      <h2 className="oslaw__related-title">Relevant wiki pages</h2>
      <ul className="oslaw__wiki-list">
        {pack.wikiPages.map((w) => (
          <li key={w.path}>
            <span className="oslaw__wiki-tier">{w.tier}</span> {w.title}
            <span className="oslaw__wiki-path">{w.path}</span>
          </li>
        ))}
      </ul>

      <h2 className="oslaw__related-title">Free help first</h2>
      <ul className="oslaw__rights-list">
        {pack.freeHelp.map((h) => (
          <li key={h.url}>
            <span>
              <strong>{h.title}</strong> — {h.blurb}
            </span>
            <a
              className="oslaw__rights-cite"
              href={h.url}
              target="_blank"
              rel="noreferrer"
              onClick={() => onClickResult?.(h.url)}
            >
              Open →
            </a>
          </li>
        ))}
      </ul>

      <h2 className="oslaw__related-title">Recommended firms</h2>
      {pack.recommendedFirms.length === 0 ? (
        <p className="oslaw__firm-empty">
          No firms listed — need 5+ indexed topic articles in the recommendations index, after free help.
          Use <strong>Find people to help</strong> for live SRA / signposts.
        </p>
      ) : (
        <ul className="oslaw__rights-list">
          {pack.recommendedFirms.map((f) => (
            <li key={f.directoryUrl}>
              <span>
                {f.name} — {f.note}
              </span>
              <a
                className="oslaw__rights-cite"
                href={f.directoryUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() => onClickResult?.(f.directoryUrl)}
              >
                Directory →
              </a>
            </li>
          ))}
        </ul>
      )}

      <h2 className="oslaw__related-title">Source documents</h2>
      <ul>
        {pack.sources.map((s) => (
          <li key={s.url + s.title}>
            <a
              href={s.url}
              target="_blank"
              rel="noreferrer"
              onClick={() => onClickResult?.(s.url, true)}
            >
              {s.title}
            </a>
            <span className="oslaw__related-kind">{s.kind}</span>
          </li>
        ))}
      </ul>
      <p className="oslaw__policy-note">{pack.policyNote}</p>
    </section>
  )
}

export function OslawView({ session, frames = [], onBack, onFindHelp }: Props) {
  const [course, setCourse] = useState<OslawCourse | null>(null)
  const [rights, setRights] = useState<RightsSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [sharpening, setSharpening] = useState(false)
  const [displayPack, setDisplayPack] = useState<AnswerPackage | null>(null)
  const [preflightIssues, setPreflightIssues] = useState<PreflightIssue[]>([])
  const mountedAt = useRef(Date.now())
  const basePack: AnswerPackage = useMemo(
    () => buildAnswerPackage(session, frames),
    [session, frames],
  )
  const answerPack = displayPack || basePack
  const showAnswerPack = Boolean(answerPack.matchedTopicId && answerPack.bullets.length)

  useEffect(() => {
    let cancelled = false
    const abort = new AbortController()
    setLoading(true)
    setRights(null)
    setDisplayPack(null)
    setPreflightIssues([])
    mountedAt.current = Date.now()
    void (async () => {
      const next = await matchOslawCourse(session, frames)
      if (cancelled) return

      const preflight = await runOslawPreflight(
        session,
        frames,
        basePack,
        next,
        abort.signal,
      )
      if (cancelled) return

      setDisplayPack(preflight.pack)
      setPreflightIssues(preflight.issues)
      setCourse(preflight.course)
      setRights(preflight.course?.rights ?? null)
      setLoading(false)

      const resultIds = [
        ...(preflight.course ? [preflight.course.pathwayId] : []),
        ...preflight.pack.wikiPages.map((w) => w.path),
        ...preflight.pack.freeHelp.map((h) => h.url),
      ]
      logSearchEvent(session, {
        view: 'oslaw',
        type: 'impression',
        resultIds,
        meta: {
          primaryMetric: session.abPrimaryMetric,
          pathway: preflight.course?.title || '',
          preflightOk: preflight.ok,
          preflightCodes: preflight.issues.map((i) => i.code).join(','),
        },
      })

      if (!preflight.course?.sourceSnippets.length) return
      setSharpening(true)
      const enhanced = await enhanceRightsSummaryWithLlm(
        session,
        preflight.course.title,
        preflight.course.rights,
        preflight.course.sourceSnippets,
      )
      if (cancelled) return
      if (enhanced) setRights(enhanced)
      setSharpening(false)
    })()
    return () => {
      cancelled = true
      abort.abort()
      const dwellMs = Date.now() - mountedAt.current
      if (dwellMs >= 800) {
        logSearchEvent(session, {
          view: 'oslaw',
          type: 'dwell',
          dwellMs,
        })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, frames])

  function logClick(resultId: string, step = false) {
    logSearchEvent(session, {
      view: 'oslaw',
      type: step ? 'step_click' : 'click',
      resultId,
    })
  }

  return (
    <div className="oslaw">
      <header className="oslaw__header">
        <button type="button" className="oslaw__back" onClick={onBack}>
          ← Back
        </button>
        <div>
          <p className="oslaw__eyebrow">OSLAW · open-source legal research</p>
          <h1 className="oslaw__title">Overview &amp; recommendation</h1>
          <p className="oslaw__lead">
            Structured answer from curated wiki + primary law (where we have a spine), then free help —
            not legal advice.
          </p>
          {session.authorityHits?.length ? (
            <ul className="oslaw__wiki-list" aria-label="Trusted authority and firm cites">
              {session.authorityHits.slice(0, 6).map((h) => (
                <li key={h.id}>
                  <span className="oslaw__wiki-tier">
                    {h.kind === 'law_firm' || h.tier === 'firm'
                      ? `firm · ${h.firm || 'commentary'}`
                      : h.tier}
                  </span>{' '}
                  <a href={h.url} target="_blank" rel="noreferrer">
                    {h.title}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </header>

      {loading && <p className="oslaw__status">Matching wiki pathways…</p>}

      {!loading && !course && !showAnswerPack && (
        <p className="oslaw__status">
          No wiki pathway matched yet. Add a clearer situation description, or find people to help
          instead.
        </p>
      )}

      {!loading && showAnswerPack && !course && (
        <div className="oslaw__body">
          {preflightIssues.some((i) => i.severity === 'block-pathway') && (
            <p className="oslaw__disclaimer">
              A mismatched wiki pathway was withheld after a pre-display quality check. Showing the
              curated answer pack only.
            </p>
          )}
          <AnswerPackBlock pack={answerPack} onClickResult={logClick} />
          <div className="oslaw__actions">
            <button type="button" className="oslaw__btn oslaw__btn--primary" onClick={onFindHelp}>
              Find people to help
            </button>
            <button type="button" className="oslaw__btn" onClick={onBack}>
              Add more to your story
            </button>
          </div>
        </div>
      )}

      {course && rights && (
        <div className="oslaw__body">
          <p className="oslaw__disclaimer">{course.disclaimer}</p>

          <section className="oslaw__pathway">
            <p className="oslaw__pathway-kicker">
              Matched pathway
              {course.domainId ? ` · ${course.domainId}` : ''}
              {course.authority ? ` · ${course.authority}` : ''}
            </p>
            <h2 className="oslaw__pathway-title">{course.title}</h2>
            {course.summary && <p className="oslaw__pathway-summary">{course.summary}</p>}
          </section>

          {course.featuredTools.length > 0 && (
            <section className="oslaw__tools">
              <p className="oslaw__tools-kicker">Recommended open tool</p>
              {course.featuredTools.map((tool) => (
                <a
                  key={tool.id}
                  className="oslaw__tool"
                  href={tool.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => logClick(tool.id, true)}
                >
                  <span className="oslaw__tool-title">{tool.title}</span>
                  <span className="oslaw__tool-detail">{tool.detail}</span>
                  <span className="oslaw__tool-cta">Open decision tree →</span>
                </a>
              ))}
            </section>
          )}

          {showAnswerPack && <AnswerPackBlock pack={answerPack} onClickResult={logClick} />}
          <section className="oslaw__rights" aria-live="polite">
            <div className="oslaw__rights-head">
              <h2 className="oslaw__rights-title">
                {showAnswerPack ? 'Pathway rights (wiki match)' : 'Your rights (from open sources)'}
              </h2>
              <span className="oslaw__rights-origin">
                {sharpening
                  ? 'Sharpening from wiki…'
                  : rights.origin === 'llm'
                    ? 'Summarised from wiki sources'
                    : rights.origin === 'wiki'
                      ? 'From compiled wiki pathway'
                      : 'From matched pathway sources'}
              </span>
            </div>
            <p className="oslaw__rights-overview">{rights.overview}</p>
            <ul className="oslaw__rights-list">
              {rights.bullets.map((b, i) => (
                <li key={`${i}-${b.text.slice(0, 24)}`}>
                  <span>{b.text}</span>
                  {b.sourceUrl && (
                    <a className="oslaw__rights-cite" href={b.sourceUrl} target="_blank" rel="noreferrer">
                      {b.sourceTitle || 'Source'} →
                    </a>
                  )}
                </li>
              ))}
            </ul>
            <p className="oslaw__rights-caveat">{rights.caveat}</p>

            {course.sourceSnippets.length > 0 && (
              <details className="oslaw__sources">
                <summary>Wiki sources used ({course.sourceSnippets.length})</summary>
                <ul>
                  {course.sourceSnippets.map((s) => (
                    <li key={s.url}>
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          <h2 className="oslaw__steps-title">Practical next steps</h2>
          <ol className="oslaw__steps">
            {course.steps.map((step, i) => (
              <li key={step.id} className="oslaw__step">
                <span className="oslaw__step-num">{i + 1}</span>
                <div>
                  <h3 className="oslaw__step-label">{step.label}</h3>
                  <p className="oslaw__step-detail">{step.detail}</p>
                  {step.url && (
                    <a className="oslaw__link" href={step.url} target="_blank" rel="noreferrer">
                      {step.sourceTitle ? `Open: ${step.sourceTitle}` : 'Open guidance'} →
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {course.related.length > 0 && (
            <section className="oslaw__related">
              <h2 className="oslaw__related-title">Related open pathways</h2>
              <ul>
                {course.related.map((r) => (
                  <li key={r.url + r.title}>
                    <a href={r.url} target="_blank" rel="noreferrer">
                      {r.title}
                    </a>
                    <span className="oslaw__related-kind">{r.kind}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="oslaw__actions">
            <button type="button" className="oslaw__btn oslaw__btn--primary" onClick={onFindHelp}>
              Find people to help
            </button>
            <button type="button" className="oslaw__btn" onClick={onBack}>
              Add more to your story
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
