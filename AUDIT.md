# Agent audit / self-fix loop (Coherence Intake)

When asked to audit or on a scheduled tick:

1. Run `npm run audit` in `coherence-intake/`.
2. If FAIL or warnings about speed: fix the code (prefer small targeted patches).
3. Re-run `npm run audit` until PASS (max 3 fix cycles).
4. Do **not** invent features; only fix bugs, type errors, broken immigration trial smoke, Phase 0 brief schema/fixtures, Phase 2 wiki/test regressions, Phase 3 coherence/constraint regressions, Phase 4 lawyer-loop/gold regressions, and speed issues (bundle, redundant LLM calls, unnecessary re-renders).
5. Do **not** commit secrets (`.env`).
6. Report briefly: what failed, what you fixed, audit PASS/FAIL.

## Speed priorities

- Avoid OpenRouter calls on every render; gate on prompt id / answer count.
- Lazy-load large JSON (immigration wiki) when opening services / notes.
- Keep main intake chunk lean.

## Bug priorities

- Build/type errors
- Immigration trial scenario detection
- Services matching for immigration corpus
- Phase 0 gold briefs / JSON handoff schema
- Phase 2 wiki compile / `npm run test:phase2` / jurisdiction filter / citation regression
- Phase 3 local fit / `npm run test:phase3` / unmet_constraints / plural frames
- Phase 4 lawyer review / `npm run test:phase4` / gold corrections / edit-distance
- Dictation / notes / progress regressions

## Out of scope

- New legal domains beyond immigration trial
- Phase 3 v2 ECHO / JavaECHO port (v1 weighted rules is enough for now)
- Phase 4 auto-retrain of models from gold (store + marks first; prompt/constraint updates are manual for now)
- UI redesign
