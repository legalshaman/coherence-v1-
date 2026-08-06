import { useEffect, useState } from 'react'
import type { SessionState } from '../types'
import type { LegalFrame } from '../lib/frames'
import {
  buildHelpPack,
  matterLabel,
  type HelpPack,
} from '../lib/services'
import type { HelpMatchResult } from '../lib/masterAgent'
import './ServicesView.css'

interface Props {
  session: SessionState
  frames?: LegalFrame[]
  helpMatch?: HelpMatchResult | null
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

function Item({ s, onOpenSraFirm }: { s: Row; onOpenSraFirm?: (sraId: string) => void }) {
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
          onClick={() => onOpenSraFirm(s.sraId!)}
        >
          View firm profile →
        </button>
      ) : s.url ? (
        <a className="services__link" href={s.url} target="_blank" rel="noreferrer">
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
}: {
  title: string
  rows: Row[]
  onOpenSraFirm?: (sraId: string) => void
}) {
  if (!rows.length) return null
  return (
    <section className="services__section">
      <h2 className="services__section-title">{title}</h2>
      <ul className="services__list">
        {rows.map((s) => (
          <Item key={s.id} s={s} onOpenSraFirm={onOpenSraFirm} />
        ))}
      </ul>
    </section>
  )
}

function FreeHelpSection({
  signpostGroups,
  legalAid,
  probono,
}: {
  signpostGroups: { title: string; rows: Row[] }[]
  legalAid: Row[]
  probono: Row[]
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
                <Item key={s.id} s={s} />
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
              <Item key={s.id} s={s} />
            ))}
          </ul>
        </div>
      )}
      {probono.length > 0 && (
        <div className="services__group">
          <h3 className="services__group-title">Pro bono clinics</h3>
          <ul className="services__list">
            {probono.map((s) => (
              <Item key={s.id} s={s} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export function ServicesView({ session, frames = [], helpMatch = null, onBack, onOpenSraFirm }: Props) {
  const [pack, setPack] = useState<HelpPack | null>(null)
  const [loading, setLoading] = useState(true)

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
  ]
    .filter(Boolean)
    .join(' · ')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void (async () => {
      const next = await buildHelpPack(session, frames)
      if (cancelled) return
      setPack(next)
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [session, frames])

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

  const agentFreeRows: Row[] =
    helpMatch?.freeHelp.map((s) => ({
      id: s.id,
      type: 'HelpMatch · free',
      title: s.title,
      blurb: s.blurb,
      url: s.url,
      phone: s.phone,
    })) ?? []

  const agentDirRows: Row[] =
    helpMatch?.directories.map((s) => ({
      id: s.id,
      type: 'HelpMatch · directory',
      title: s.title,
      blurb: s.blurb,
      url: s.url,
    })) ?? []

  const agentSolRows: Row[] =
    helpMatch?.solicitors.map((s) => ({
      id: s.id,
      type: 'HelpMatch · solicitor signpost',
      title: s.title,
      blurb: s.blurb,
      url: s.url,
      sraId: s.sraId,
    })) ?? []

  const freeRows: Row[] = [
    ...agentFreeRows,
    ...signRows.filter((r) => !agentFreeRows.some((a) => a.title === r.title)),
    ...aidRows,
    ...proRows,
  ]

  const guidanceRows: Row[] = [...phase2Rows, ...v1Rows]

  const empty =
    !loading &&
    !freeRows.length &&
    !sraRows.length &&
    !dirRows.length &&
    !agentDirRows.length &&
    !agentSolRows.length &&
    !guidanceRows.length

  return (
    <div className="services">
      <header className="services__header">
        <button type="button" className="services__back" onClick={onBack}>
          ← Back to timeline
        </button>
        <h1 className="services__title">Matching help</h1>
        <p className="services__sub">{placeLine}</p>
        {helpMatch && (
          <p className="services__hint">
            HelpMatch: free help first ({helpMatch.freeHelp.length}), directories (
            {helpMatch.directories.length}), then SRA solicitors ({helpMatch.solicitors.length}) —
            policy <code>{helpMatch.policy}</code>
            {helpMatch.sra?.reachable
              ? ` · live register ${helpMatch.sra.total?.toLocaleString() ?? '—'} orgs`
              : helpMatch.sra?.configured
                ? ' · live SRA unreachable (start Podman Postgres on :5433)'
                : ' · live SRA offline (set DATABASE_URL)'}
            .
          </p>
        )}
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
                ? 'Live SRA register temporarily unreachable — start Podman Postgres (`./podman-postgres-data.sh` on :5433) then refresh.'
                : 'SRA live search offline (set DATABASE_URL to 127.0.0.1:5433).'}{' '}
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
          {agentFreeRows.length > 0 && (
            <Section title="HelpMatch — free help first" rows={agentFreeRows} onOpenSraFirm={onOpenSraFirm} />
          )}
          <FreeHelpSection
            signpostGroups={signpostGroups}
            legalAid={aidRows}
            probono={proRows}
          />
          {agentDirRows.length > 0 && (
            <Section
              title="HelpMatch — find a regulated solicitor"
              rows={agentDirRows}
              onOpenSraFirm={onOpenSraFirm}
            />
          )}
          {agentSolRows.length > 0 && (
            <Section
              title="HelpMatch — SRA solicitors (after free help)"
              rows={agentSolRows}
              onOpenSraFirm={onOpenSraFirm}
            />
          )}
          {/* Fallback live list only when HelpMatch did not already return SRA hits */}
          {(!(helpMatch?.solicitors || []).some((s) => s.type === 'sra-live' || s.id?.startsWith('sra-live:'))) && (
            <Section
              title="SRA-regulated solicitors (live register)"
              rows={sraRows}
              onOpenSraFirm={onOpenSraFirm}
            />
          )}
          <Section title="Official directories" rows={dirRows} />
          <Section title="Guidance (UK legal wiki)" rows={guidanceRows} />
        </>
      )}

      <p className="services__note">
        Signposts only — verify regulation and suitability yourself. Not a recommendation ranking. Not legal
        advice. HelpMatch runs in the master pipeline (free help first). SRA firm cards come from the live
        synced register when DATABASE_URL is available; otherwise use the official directory links.
      </p>
    </div>
  )
}
