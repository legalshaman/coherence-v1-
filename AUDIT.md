# Agent audit / self-fix loop (Coherence Intake)

When asked to audit or on a scheduled tick:

1. Run `npm run audit` in `coherence-intake/`.
2. If FAIL or warnings about speed: fix the code (prefer small targeted patches).
3. Re-run `npm run audit` until PASS (max 3 fix cycles).
4. Do **not** invent features; only fix bugs, type errors, broken immigration trial smoke, and speed issues (bundle, redundant LLM calls, unnecessary re-renders).
5. Do **not** commit secrets (`.env`).
6. Report briefly: what failed, what you fixed, audit PASS/FAIL.

## Speed priorities

- Avoid OpenRouter calls on every render; gate on prompt id / answer count.
- Lazy-load large JSON (immigration knowledge) when opening services.
- Keep main intake chunk lean.

## Bug priorities

- Build/type errors
- Immigration trial scenario detection
- Services matching for immigration corpus
- Dictation / notes / progress regressions

## Out of scope

- New legal domains beyond immigration trial
- Phase 2 search engine
- UI redesign
