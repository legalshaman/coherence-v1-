import { useEffect, useRef, useState } from 'react'
import type { SessionState } from '../types'
import type { LegalFrame } from '../lib/frames'
import {
  buildHelpPack,
  matterLabel,
  type HelpPack,
} from '../lib/services'
import { logSearchEvent } from '../lib/searchAnalytics'
import './ServicesView.css'

interface Props {
  session: SessionState
  frames?: LegalFrame[]
  onBack: () => void
  onOpenSraFirm?: (sraId: string) => void
}

type Row = {
  id: string
  type: string
  title: string
  blurb: string
  url?: string
  phone?: string
  sraId?: string
}

type SignpostRow = Row & { section: string }

function Item({
  s,
  onOpenSraFirm,
  onResultClick,
}: {
  s: Row
  onOpenSraFirm?: (sraId: string) => void
  onResultClick?: (id: string) => void
}) {
  return (
    <li className="services__item">
      <div className="services__type">{s.type}</div>
      <h3 className="services__name">{s.title}</h3>
      {s.blurb && <p className="services__blurb">{s.blurb}</p>}
      {s.phone && <p className="services__phone">{s.phone}</p>}
      {s.sraId && onOpenSraFirm ? (
        <button
          type="button"
          className="services__link services__link--button"
          onClick={() => {
            onResultClick?.(s.id)
            onOpenSraFirm(s.sraId!)
          }}
        >
          View firm profile →
        </button>
      ) : s.url ? (
        <a
          className="services__link"
          href={s.url}
          target="_blank"
          rel="noreferrer"
          onClick={() => onResultClick?.(s.id)}
        >
          Open link →
        </a>
      ) : null}
    </li>
  )
}

function Section({
  title,
  rows,
  onOpenSraFirm,
  onResultClick,
}: {
  title: string
  rows: Row[]
  onOpenSraFirm?: (sraId: string) => void
  onResultClick?: (id: string) => void
}) {
  if (!rows.length) return null
  return (
    <section className="services__section">
      <h2 className="services__section-title">{title}</h2>
      <ul className="services__list">
        {rows.map((s) => (
          <Item key={s.id} s={s} onOpenSraFirm={onOpenSraFirm} onResultClick={onResultClick} />
        ))}
      </ul>
    </section>
  )
}

function FreeHelpSection({
  signpostGroups,
  legalAid,
  probono,
  onResultClick,
}: {
  signpostGroups: { title: string; rows: Row[] }[]
  legalAid: Row[]
  probono: Row[]
  onResultClick?: (id: string) => void
}) {
  const hasContent =
    signpostGroups.some((g) => g.rows.length > 0) || legalAid.length > 0 || probono.length > 0
  if (!hasContent) return null

  return (
    <section className="services__section services__section--free">
      <h2 className="services__section-title">Free help &amp; signposting</h2>
      <p className="services__section-lead">Start here — these services are free to use.</p>
      {signpostGroups.map((group) =>
        group.rows.length ? (
          <div key={group.title} className="services__group">
            <h3 className="services__group-title">{group.title}</h3>
            <ul className="services__list">
              {group.rows.map((s) => (
                <Item key={s.id} s={s} onResultClick={onResultClick} />
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {legalAid.length > 0 && (
        <div className="services__group">
          <h3 className="services__group-title">Legal aid</h3>
          <ul className="services__list">
            {legalAid.map((s) => (
              <Item key={s.id} s={s} onResultClick={onResultClick} />
            ))}
          </ul>
        </div>
      )}
      {probono.length > 0 && (
        <div className="services__group">
          <h3 className="services__group-title">Pro bono clinics</h3>
          <ul className="services__list">
            {probono.map((s) => (
              <Item key={s.id} s={s} onResultClick={onResultClick} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export function ServicesView({ session, frames = [], onBack, onOpenSraFirm }: Props) {
  const [pack, setPack] = useState<HelpPack | null>(null)
  const [loading, setLoading] = useState(true)
  const mountedAt = useRef(Date.now())

  const placeLine = [
    matterLabel(session.matterType),
    session.locationHint
      ? session.locationHint
      : session.jurisdiction === 'EnglandWales'
        ? 'England & Wales'
        : session.jurisdiction === 'Unknown'
          ? ''
          : session.jurisdiction === 'NorthernIreland'
            ? 'Northern Ireland'
            : session.jurisdiction,
    session.goal ? `Goal: ${session.goal}` : '',
    session.abPrimaryMetric !== 'unset' ? `AB: ${session.abPrimaryMetric}` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    mountedAt.current = Date.now()
    void (async () => {
      const next = await buildHelpPack(session, frames)
      if (cancelled) return
      setPack(next)
      setLoading(false)
      const resultIds = [
        ...(session.authorityHits || []).map((h) =>
          h.kind === 'law_firm' || h.tier === 'firm' ? `firm-${h.id}` : `auth-${h.id}`,
        ),
        ...next.signposts.map((s) => s.id),
        ...next.legalAid.map((s) => s.id),
        ...next.sraFirms.map((s) => s.id),
        ...next.directories.map((s) => s.id),
        ...next.phase2Wiki.map((s) => s.id),
        ...next.v1Wiki.map((s) => s.id),
        ...next.probono.map((s) => s.id),
      ]
      logSearchEvent(session, {
        view: 'services',
        type: 'impression',
        resultIds,
        meta: { primaryMetric: session.abPrimaryMetric },
      })
    })()
    return () => {
      cancelled = true
      const dwellMs = Date.now() - mountedAt.current
      if (dwellMs >= 800) {
        logSearchEvent(session, {
          view: 'services',
          type: 'dwell',
          dwellMs,
        })
      }
    }
  }, [session, frames])

  function onResultClick(id: string) {
    logSearchEvent(session, {
      view: 'services',
      type: 'click',
      resultId: id,
    })
  }

  const phase2Rows: Row[] =
    pack?.phase2Wiki.map((s) => ({
      id: s.id,
      type: `Wiki · ${s.topic}`,
      title: s.title,
      blurb: s.description,
      url: s.sourceUrl,
    })) ?? []

  const v1Rows: Row[] =
    pack?.v1Wiki.map((s) => ({
      id: s.id,
      type: `Knowledge · ${s.topic}`,
      title: s.title,
      blurb: s.description,
      url: s.sourceUrl,
    })) ?? []

  const signRows: SignpostRow[] =
    pack?.signposts.map((s) => ({
      id: s.id,
      type: 'Free service',
      title: s.title,
      blurb: s.blurb,
      url: s.url,
      phone: s.phone,
      section: s.section,
    })) ?? []

  const aidRows: Row[] =
    pack?.legalAid.map((s) => ({
      id: s.id,
      type: s.type,
      title: s.title,
      blurb: s.blurb,
      url: s.url,
      phone: s.phone,
    })) ?? []

  const sraRows: Row[] =
    pack?.sraFirms.map((s) => ({
      id: s.id,
      type: s.type,
      title: s.title,
      blurb: s.blurb,
      phone: s.phone,
      sraId: s.sraId,
    })) ?? []

  const proRows: Row[] =
    pack?.probono.map((s) => ({
      id: s.id,
      type: s.type,
      title: s.title,
      blurb: s.blurb,
      url: s.url,
      phone: s.phone,
    })) ?? []

  const dirRows: Row[] =
    pack?.directories.map((s) => ({
      id: s.id,
      type: s.type,
      title: s.title,
      blurb: s.blurb,
      url: s.url,
    })) ?? []

  const signpostGroupOrder: string[] = []
  const signpostGroupMap = new Map<string, Row[]>()
  for (const row of signRows) {
    if (!signpostGroupMap.has(row.section)) {
      signpostGroupOrder.push(row.section)
      signpostGroupMap.set(row.section, [])
    }
    signpostGroupMap.get(row.section)!.push(row)
  }
  const signpostGroups = signpostGroupOrder.map((title) => ({
    title,
    rows: signpostGroupMap.get(title) ?? [],
  }))

  const authorityOfficial = (session.authorityHits || []).filter(
    (h) => h.kind !== 'law_firm' && h.tier !== 'firm',
  )
  const authorityFirms = (session.authorityHits || []).filter(
    (h) => h.kind === 'law_firm' || h.tier === 'firm',
  )

  const authorityRows: Row[] = authorityOfficial.map((h) => ({
    id: `auth-${h.id}`,
    type: `Trusted · ${h.tier}`,
    title: h.title,
    blurb: session.authorityAuditOk
      ? 'Curated UK authority page (offline match — not live crawl).'
      : 'Matched from curated seeds — treat carefully; not legal advice.',
    url: h.url,
  }))

  const firmRows: Row[] = authorityFirms.map((h) => ({
    id: `firm-${h.id}`,
    type: `Law firm · ${h.firm || 'commentary'}`,
    title: h.title,
    blurb: `${h.firm || 'UK firm'} blog commentary — not official GOV.UK guidance, not an endorsement, not legal advice. Check SRA registration before instructing anyone.`,
    url: h.url,
  }))

  const freeRows: Row[] = [...signRows, ...aidRows, ...proRows]

  const guidanceRows: Row[] = [...phase2Rows, ...v1Rows]

  const empty =
    !loading &&
    !authorityRows.length &&
    !firmRows.length &&
    !freeRows.length &&
    !sraRows.length &&
    !dirRows.length &&
    !guidanceRows.length

  return (
    <div className="services">
      <header className="services__header">
        <button type="button" className="services__back" onClick={onBack}>
          ← Back to timeline
        </button>
        <h1 className="services__title">Matching help</h1>
        <p className="services__sub">{placeLine}</p>
        {pack && !loading && pack.sraFirms.length > 0 && !session.locationHint && (
          <p className="services__hint">
            Add your town or postcode on the timeline to rank nearby Consumer solicitors first.
            {session.matterType === 'consumer' &&
              ' Firms shown list Consumer work on the SRA register — confirm they take used-car / faulty-goods cases.'}
          </p>
        )}
        {pack && (
          <p className="services__trial">
            {pack.meta.phase2
              ? `Phase 2 wiki: ${pack.meta.phase2.name}${
                  pack.meta.phase2.pageCount != null ? ` · ${pack.meta.phase2.pageCount} pages` : ''
                } from ${pack.meta.phase2.articleCount} catalogue sources. `
              : ''}
            {pack.meta.v1
              ? `V1 knowledge: ${pack.meta.v1.immigrationCount} immigration + ${pack.meta.v1.gettingHelpCount} getting-help articles · legal aid + signposting imported. `
              : ''}
            {pack.meta.sra?.reachable
              ? `Live SRA register: ${pack.meta.sra.total?.toLocaleString() ?? '—'} organisations.`
              : pack.meta.sra?.configured
                ? 'Live SRA register temporarily unreachable — restart Postgres (`docker restart legal-shaman-pg`) then refresh.'
                : 'SRA live search offline (set DATABASE_URL).'}{' '}
            Not legal advice — verify live pages and regulation yourself.
          </p>
        )}
      </header>

      {loading ? (
        <p className="services__blurb">Loading matching guidance…</p>
      ) : empty ? (
        <p className="services__blurb">No matches yet — try adding a place or more detail.</p>
      ) : (
        <>
          <Section
            title="Trusted UK guidance (official)"
            rows={authorityRows}
            onResultClick={onResultClick}
          />
          <Section
            title="Law firm commentary (cited blogs)"
            rows={firmRows}
            onResultClick={onResultClick}
          />
          <FreeHelpSection
            signpostGroups={signpostGroups}
            legalAid={aidRows}
            probono={proRows}
            onResultClick={onResultClick}
          />
          <Section
            title="SRA-regulated solicitors (live register)"
            rows={sraRows}
            onOpenSraFirm={onOpenSraFirm}
            onResultClick={onResultClick}
          />
          <Section title="Official directories" rows={dirRows} onResultClick={onResultClick} />
          <Section title="Guidance (UK legal wiki)" rows={guidanceRows} onResultClick={onResultClick} />
        </>
      )}

      <p className="services__note">
        Signposts only — verify regulation and suitability yourself. Firm blog cites are commentary, not
        primary law and not a recommendation to instruct that firm. Not legal advice. SRA firm cards come
        from the live synced register when DATABASE_URL is available; otherwise use the official directory
        links below.
      </p>
    </div>
  )
}
