# Coherence Intake (Phase 1 UI)

Simple black-and-white timeline intake for **Legal Shaman · Coherence #1**.

## Run

```bash
cp .env.example .env
# put your OpenRouter key in .env
npm install
npm run dev
```

Open http://127.0.0.1:5173/

## OpenRouter (LLM orchestrator)

With `OPENROUTER_API_KEY` set, intake uses OpenRouter to:

1. **Compile the timeline** from long pastes (ordered events, parties, documents)
2. **Retrieve** from the Dworkin-style coherence wiki + legal_shaman Areas/Reference/Getting Help + CRA spine
3. **Ask one knowledge-grounded follow-up** (not a redundant “walk through what happened”)

Heuristics still run as a fast baseline and as **fallback** when the key is missing or the model fails.

1. Copy `.env.example` → `.env`
2. Set `OPENROUTER_API_KEY` from https://openrouter.ai/keys
3. Optional: `OPENROUTER_MODEL` (default `openai/gpt-4o-mini`)
4. Optional knowledge paths:
   - `LEGAL_SHAMAN_ROOT` (default `/home/pravda/Projects/legal_shaman`)
   - `LEGAL_SHAMAN_WIKI_INDEX` (default Signpost `wiki-index.json`)
5. Restart `npm run dev`

Header shows `· OpenRouter`, or `· compiling timeline…` / `· grounding…` while orchestrating.

Smoke (needs key): `node scripts/eval-orchestrate.mjs`

The key stays **server-side** via Vite middleware (`/api/llm/orchestrate`, `/api/llm/question`).

## OpenRouter (legacy question rewrite)

Heuristics may still choose a **causation gap**; OpenRouter can also **rewrite** that question when orchestrate is not used (short gap answers).

The key stays **server-side** via Vite middleware (`/api/llm/question`).  
If the key is missing or the model fails validation, the template question is kept.

Header shows `· OpenRouter` when configured, or `· sharpening…` while rewriting.

## Legal Knowledge index (all collections)

Flat catalogues from `../LS R&D/05 Legal Knowledge/` (Visas, GOV.UK, CAB, AdviceNow, CPR, legislation.gov.uk, Lawhive, Taylor Rose):

```bash
npm run index:knowledge -- --all
# or: npm run index:knowledge -- --collection uk-visas-immigration
```

- Per collection: `src/data/catalogues/<id>.json`
- Manifest: `src/data/catalogues/_manifest.json` (counts; legislation marked `bulk` for on-demand filtering)
- Legacy Visas mirror: `src/data/immigrationKnowledge.json` (`index:immigration` still works)

**Authority (retrieve / brief):** primary = GOV.UK / Visas / CPR / legislation.gov.uk · secondary = Citizens Advice / AdviceNow · tertiary = Lawhive / Taylor Rose.

## Phase 1 trial (immigration)

Manual scenarios: `src/data/immigrationTrialScenarios.json`. Immigration matters → **Show services** matches primary Visas/GOV.UK pages; other C1 matters use the matching domain wiki.

## Phase 0 handoff (immigration)

Complements Phase 1 with a frozen solicitor brief contract:

- Schema types: `src/lib/briefSchema.ts` (`c1.brief.v0`)
- Live builder + JSON export: `buildSolicitorBrief` / **Download JSON** on Notes
- Compliance + urgent routing: `src/lib/compliance.ts`
- Gold fixtures (5 fictional briefs): `src/data/phase0ImmigrationBriefs.json`
- Audit checks: `npm run audit` (phase0_gold_*)

## Phase 2 wiki (multi-domain)

Compiled legal wikis (LLM Wiki pattern) for C1 domains: **immigration, housing, employment, debt, family, consumer**.

```bash
npm run wiki:compile          # all domains
npm run wiki:check            # drift vs catalogues
npm run wiki:compile -- --domain housing
```

| Domain | Markdown | App JSON |
|--------|----------|----------|
| immigration | `wiki/domains/immigration/` (+ legacy `wiki/immigration/`) | `src/data/wikis/immigrationWiki.json` (+ `immigrationWiki.json`) |
| housing … consumer | `wiki/domains/<id>/` | `src/data/wikis/<id>Wiki.json` |

- Domain configs: `scripts/lib/domains/*.mjs`
- Compiler: `scripts/compile-domain-wiki.mjs`
- Runtime: `src/lib/wiki.ts` (`loadWiki`, `activeDomains`, authority scoring) → Services + brief `candidate_sources`
- Frame packs: `src/lib/frames.ts` (`imm-*`, `hous-*`, `emp-*`, `debt-*`, `fam-*`, `cons-*`)
- Tests: `npm run test:phase2` (also in `npm run audit`)
  - Fixtures: `src/data/phase2WikiScenarios.json` (≥2 scenarios per domain)
  - Harness: `scripts/lib/phase2-harness.mjs`

## V1 platform import (wiki · legal aid · signposting · directories)

Pull curated slices from the Legal Shaman V1 app (`V1Legal_Shaman`) so Matching help stays current:

```bash
# default looks for /home/pravda_leno/V1Legal_Shaman — or set V1_ROOT
npm run import:v1
```

| Dataset | App file | What it is |
|---------|----------|------------|
| Immigration + Getting Help wiki | `src/data/v1WikiKnowledge.json` | ~152 + 47 articles from V1 Obsidian index |
| Legal aid (immigration/asylum) | `src/data/v1LegalAidImmigration.json` | GOV.UK directory slice (~167) |
| Signposting | `src/data/v1Signposting.json` | 16 sections / ~165 national resources |
| Pro bono | `src/data/v1Probono.json` | Curated law centres / clinics |
| Directories | `src/data/v1Directories.json` | SRA register, Law Society, OISC, legal-aid finder, CAB, LawWorks, Advocate |

Matchers: `src/lib/v1Wiki.ts`, `signposting.ts`, `legalAid.ts`, `directories.ts`, `sraLive.ts` → `buildHelpPack` in `services.ts`.

**Live SRA:** with `DATABASE_URL` pointing at the synced V1 Postgres (`sra_organisations`), Matching help calls `/api/sra/search` (Vite middleware) and shows **SRA-regulated firms (live)**. Refresh the register from V1 with `npm run sra:sync`.

**Note:** The full SRA organisation register is synced live (API → Postgres) and is not committed to Git. Official SRA / Law Society directory links remain as fallbacks.

## Phase 3 coherence (immigration)

Local fit / constraint pass after frames + wiki retrieve:

- Module: `src/lib/coherence.ts` (session graph + weighted maximiser v1)
- Re-ranks frame chips via `proposeCoherentFrames`
- **Interactive asks:** `nextInteractiveAsk` merges unmet constraints with causation gaps (coherence-first)
- **Search:** `retrieveWithCoherence` probes wiki → fit → re-retrieves from ranked frames (Services + Notes)
- Fills brief `unmet_constraints` + `conflicts_detected` (not intake gaps)
- Tests: `npm run test:phase3` (also in `npm test` / `npm run audit`)
  - Harness: `scripts/lib/phase3-harness.mjs`
- Interactive loop eval (understanding / questions / search): `npm run eval:interactive`

## Phase 4 lawyer loop (immigration)

Solicitor accept / edit / reject on the Phase 0 brief (frames from Phase 1/3, wiki sources from Phase 2, facts/goal from Phase 1):

- **Solicitor login / sign-up** — separate from the client intake (`Solicitor login` in the header). Lay clients never see the review UI.
- Module: `src/lib/lawyerAuth.ts` + portal `LawyerPortal` / `LawyerLogin`
- Review module: `src/lib/lawyerLoop.ts` (edit marks + gold store + edit-distance)
- Client **Notes for your Lawyer** = handoff only (`audience="client"`); optional **Share to solicitor inbox**
- Lawyer portal = review + **Save gold** (`audience="lawyer"`)
- JSON handoff may include `lawyer_review` (soft extension on `c1.brief.v0`) — only after solicitor marks
- Sample gold: `src/data/phase4GoldCorrections.json`
- Tests: `npm run test:phase4` (also in `npm test` / `npm run audit`)
  - Harness: `scripts/lib/phase4-harness.mjs`
- **Exit signal:** rolling edit-distance on gold marks trends down over time
- Trial auth is browser-local; swap for firm IdP before production
