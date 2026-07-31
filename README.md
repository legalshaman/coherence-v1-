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

## OpenRouter (LLM backup)

Heuristics still choose the **causation gap**. OpenRouter only **rewrites** the question to be more powerful and grounded.

1. Copy `.env.example` → `.env`
2. Set `OPENROUTER_API_KEY` from https://openrouter.ai/keys
3. Optional: `OPENROUTER_MODEL` (default `openai/gpt-4o-mini`)
4. Restart `npm run dev`

The key stays **server-side** via Vite middleware (`/api/llm/question`).  
If the key is missing or the model fails validation, the template question is kept.

Header shows `· OpenRouter` when configured, or `· sharpening…` while rewriting.

## Phase 1 trial (immigration only)

Before adding housing/PI knowledge, trial against:

`../LS R&D/05 Legal Knowledge/UK Visas and Immigration`

- Indexed to `src/data/immigrationKnowledge.json` (160 articles)
- Re-index: `node scripts/index-immigration-knowledge.mjs`
- Manual scenarios: `src/data/immigrationTrialScenarios.json`

Immigration matters → **Show services** matches GOV.UK pages from that corpus.
