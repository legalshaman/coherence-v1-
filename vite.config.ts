import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const __viteDir = path.dirname(fileURLToPath(import.meta.url))

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function openRouterPlugin(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), '')
  const apiKey = env.OPENROUTER_API_KEY || ''
  const model = env.OPENROUTER_MODEL || 'openai/gpt-4o-mini'
  const siteUrl = env.OPENROUTER_SITE_URL || 'http://localhost:5173'
  const siteName = env.OPENROUTER_SITE_NAME || 'Legal Shaman Coherence Intake'

  // Propagate knowledge paths for orchestrate retrieve
  if (env.LEGAL_SHAMAN_ROOT) process.env.LEGAL_SHAMAN_ROOT = env.LEGAL_SHAMAN_ROOT
  if (env.LEGAL_SHAMAN_WIKI_INDEX) process.env.LEGAL_SHAMAN_WIKI_INDEX = env.LEGAL_SHAMAN_WIKI_INDEX
  if (apiKey) process.env.OPENROUTER_API_KEY = apiKey
  if (model) process.env.OPENROUTER_MODEL = model
  if (siteUrl) process.env.OPENROUTER_SITE_URL = siteUrl
  if (siteName) process.env.OPENROUTER_SITE_NAME = siteName

  async function handleQuestion(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json')

    if (req.method === 'GET') {
      res.statusCode = 200
      res.end(JSON.stringify({ configured: Boolean(apiKey), model }))
      return
    }

    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }

    if (!apiKey) {
      res.statusCode = 503
      res.end(JSON.stringify({ error: 'OPENROUTER_API_KEY not set', fallback: true }))
      return
    }

    try {
      const raw = await readBody(req)
      const body = JSON.parse(raw) as {
        system?: string
        user?: string
      }

      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': siteUrl,
          'X-Title': siteName,
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: body.system ?? '' },
            { role: 'user', content: body.user ?? '' },
          ],
        }),
      })

      const data = (await upstream.json()) as {
        error?: { message?: string }
        choices?: { message?: { content?: string } }[]
      }

      if (!upstream.ok) {
        res.statusCode = upstream.status
        res.end(
          JSON.stringify({
            error: data.error?.message || 'OpenRouter request failed',
            fallback: true,
          }),
        )
        return
      }

      const content = data.choices?.[0]?.message?.content ?? ''
      res.statusCode = 200
      res.end(JSON.stringify({ content, model }))
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Proxy error',
          fallback: true,
        }),
      )
    }
  }

  async function handleMaster(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json')

    if (req.method === 'GET') {
      res.statusCode = 200
      res.end(JSON.stringify({ configured: Boolean(apiKey), model, endpoint: 'master' }))
      return
    }

    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }

    try {
      const raw = await readBody(req)
      const body = JSON.parse(raw) as {
        session?: Record<string, unknown>
        latestText?: string
        heuristicPrompt?: { id?: string; text?: string; reason?: string }
        frameIds?: string[]
        mode?: 'intake' | 'answer'
      }

      const { masterOrchestrate } = await import(
        path.join(__viteDir, 'scripts/lib/master-orchestrate.mjs')
      )

      const result = await masterOrchestrate({
        session: body.session || {},
        latestText: body.latestText || '',
        heuristicPrompt: body.heuristicPrompt || null,
        frameIds: body.frameIds || [],
        mode: body.mode || 'intake',
        maxAnswerRetries: body.mode === 'answer' ? 2 : 1,
      })

      res.statusCode = 200
      res.end(JSON.stringify(result))
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Master orchestrate error',
          fallback: true,
        }),
      )
    }
  }

  async function handleBrief(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json')

    if (req.method === 'GET') {
      res.statusCode = 200
      res.end(JSON.stringify({ configured: Boolean(apiKey), model, endpoint: 'brief' }))
      return
    }

    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }

    try {
      const raw = await readBody(req)
      const body = JSON.parse(raw) as {
        session?: Record<string, unknown>
        latestText?: string
      }

      const { understandBriefWithLlm, understandBriefHeuristic } = await import(
        path.join(__viteDir, 'scripts/lib/brief-agent.mjs')
      )

      const latestText = body.latestText || ''
      const session = body.session || {}
      const result = apiKey
        ? await understandBriefWithLlm(latestText, session)
        : understandBriefHeuristic(latestText, session)

      res.statusCode = 200
      res.end(JSON.stringify(result))
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Brief agent error',
          fallback: true,
        }),
      )
    }
  }

  async function handleOrchestrate(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json')

    if (req.method === 'GET') {
      res.statusCode = 200
      res.end(JSON.stringify({ configured: Boolean(apiKey), model, endpoint: 'orchestrate' }))
      return
    }

    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }

    if (!apiKey) {
      res.statusCode = 503
      res.end(JSON.stringify({ error: 'OPENROUTER_API_KEY not set', fallback: true }))
      return
    }

    try {
      const raw = await readBody(req)
      const body = JSON.parse(raw) as {
        session?: Record<string, unknown>
        latestText?: string
        clarifiers?: { id: string; text: string; reason: string }[]
        heuristicPrompt?: { id?: string; text?: string; reason?: string }
        frameIds?: string[]
      }

      const { orchestrateIntake } = await import(
        path.join(__viteDir, 'scripts/lib/llm-orchestrate.mjs')
      )

      const result = await orchestrateIntake({
        session: body.session || {},
        latestText: body.latestText || '',
        clarifiers: body.clarifiers || [],
        heuristicPrompt: body.heuristicPrompt || null,
        frameIds: body.frameIds || [],
      })

      if (!result) {
        res.statusCode = 502
        res.end(JSON.stringify({ error: 'Orchestrate failed', fallback: true }))
        return
      }

      res.statusCode = 200
      res.end(
        JSON.stringify({
          timeline: result.timeline,
          snippets: result.snippets,
          prompt: result.prompt,
          model: result.model || model,
        }),
      )
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Orchestrate error',
          fallback: true,
        }),
      )
    }
  }

  return {
    name: 'openrouter-api',
    configureServer(server) {
      server.middlewares.use('/api/llm/question', (req, res) => {
        void handleQuestion(req, res)
      })
      server.middlewares.use('/api/llm/status', (req, res) => {
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ configured: Boolean(apiKey), model }))
          return
        }
        res.statusCode = 405
        res.end('Method not allowed')
      })
      server.middlewares.use('/api/llm/orchestrate', (req, res) => {
        void handleOrchestrate(req, res)
      })
      server.middlewares.use('/api/llm/brief', (req, res) => {
        void handleBrief(req, res)
      })
      server.middlewares.use('/api/llm/master', (req, res) => {
        void handleMaster(req, res)
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/llm/question', (req, res) => {
        void handleQuestion(req, res)
      })
      server.middlewares.use('/api/llm/status', (req, res) => {
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ configured: Boolean(apiKey), model }))
          return
        }
        res.statusCode = 405
        res.end('Method not allowed')
      })
      server.middlewares.use('/api/llm/orchestrate', (req, res) => {
        void handleOrchestrate(req, res)
      })
      server.middlewares.use('/api/llm/brief', (req, res) => {
        void handleBrief(req, res)
      })
      server.middlewares.use('/api/llm/master', (req, res) => {
        void handleMaster(req, res)
      })
    },
  }
}

function sraSearchPlugin(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), '')
  const databaseUrl = env.DATABASE_URL || env.DATA_DATABASE_URL || ''
  let pool: pg.Pool | null = null

  function resetPool() {
    if (pool) {
      void pool.end().catch(() => {})
      pool = null
    }
  }

  function getPool(): pg.Pool | null {
    if (!databaseUrl) return null
    if (!pool) {
      pool = new pg.Pool({
        connectionString: databaseUrl,
        max: 4,
        idleTimeoutMillis: 20_000,
        connectionTimeoutMillis: 8_000,
      })
      pool.on('error', () => {
        resetPool()
      })
    }
    return pool
  }

  async function queryWithRetry<T>(sql: string, params: unknown[]): Promise<T> {
    try {
      return (await getPool()!.query(sql, params)) as T
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/terminated unexpectedly|ECONNRESET|connection/i.test(msg)) {
        resetPool()
        return (await getPool()!.query(sql, params)) as T
      }
      throw err
    }
  }

  let commentsTableReady = false

  async function ensureCommentsTable() {
    if (commentsTableReady || !databaseUrl) return
    await queryWithRetry(
      `
      CREATE TABLE IF NOT EXISTS sra_organisation_comments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        sra_id VARCHAR(64) NOT NULL,
        author_name VARCHAR(80) NOT NULL DEFAULT 'Anonymous',
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT sra_organisation_comments_body_len CHECK (char_length(body) BETWEEN 1 AND 2000)
      )
    `,
      [],
    )
    await queryWithRetry(
      `
      CREATE INDEX IF NOT EXISTS sra_organisation_comments_sra_id_created_at_idx
        ON sra_organisation_comments (sra_id, created_at DESC)
    `,
      [],
    )
    commentsTableReady = true
  }

  function parseOrganisationPath(url: string): { sraId: string; subpath: string } | null {
    const path = (url || '').split('?')[0] || ''
    const match = path.match(/^\/api\/sra\/organisation\/([^/]+)(?:\/(.*))?$/)
    if (!match) return null
    return { sraId: decodeURIComponent(match[1]), subpath: match[2] || '' }
  }

  function mapCommentRow(row: Record<string, unknown>) {
    return {
      id: String(row.id),
      sraId: String(row.sra_id),
      authorName: String(row.author_name || 'Anonymous'),
      body: String(row.body),
      createdAt: new Date(String(row.created_at)).toISOString(),
    }
  }

  async function organisationExists(sraId: string): Promise<boolean> {
    const result = await queryWithRetry<{ rows: { ok: number }[] }>(
      'SELECT 1::int AS ok FROM sra_organisations WHERE sra_id = $1 LIMIT 1',
      [sraId],
    )
    return result.rows.length > 0
  }

  async function handleListComments(res: ServerResponse, sraId: string) {
    res.setHeader('Content-Type', 'application/json')
    if (!databaseUrl) {
      res.statusCode = 503
      res.end(JSON.stringify({ comments: [], shared: false, error: 'DATABASE_URL not set' }))
      return
    }
    try {
      await ensureCommentsTable()
      const result = await queryWithRetry<{ rows: Record<string, unknown>[] }>(
        `
        SELECT id, sra_id, author_name, body, created_at
        FROM sra_organisation_comments
        WHERE sra_id = $1
        ORDER BY created_at DESC
        LIMIT 100
      `,
        [sraId],
      )
      res.statusCode = 200
      res.end(
        JSON.stringify({
          comments: result.rows.map(mapCommentRow),
          shared: true,
        }),
      )
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          comments: [],
          shared: false,
          error: err instanceof Error ? err.message : 'comments lookup failed',
        }),
      )
    }
  }

  async function handlePostComment(req: IncomingMessage, res: ServerResponse, sraId: string) {
    res.setHeader('Content-Type', 'application/json')
    if (!databaseUrl) {
      res.statusCode = 503
      res.end(JSON.stringify({ error: 'DATABASE_URL not set', shared: false }))
      return
    }
    try {
      const raw = await readBody(req)
      const body = JSON.parse(raw) as { authorName?: string; body?: string }
      const message = String(body.body || '')
        .replace(/\0/g, '')
        .trim()
      const authorName = String(body.authorName || '')
        .replace(/\0/g, '')
        .trim()
        .slice(0, 80)

      if (message.length < 1 || message.length > 2000) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'Message must be 1–2000 characters' }))
        return
      }

      await ensureCommentsTable()
      if (!(await organisationExists(sraId))) {
        res.statusCode = 404
        res.end(JSON.stringify({ error: 'Organisation not found' }))
        return
      }

      const result = await queryWithRetry<{ rows: Record<string, unknown>[] }>(
        `
        INSERT INTO sra_organisation_comments (sra_id, author_name, body)
        VALUES ($1, $2, $3)
        RETURNING id, sra_id, author_name, body, created_at
      `,
        [sraId, authorName || 'Anonymous', message],
      )

      res.statusCode = 201
      res.end(
        JSON.stringify({
          comment: mapCommentRow(result.rows[0]),
          shared: true,
        }),
      )
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'comment post failed',
          shared: false,
        }),
      )
    }
  }

  async function handleOrganisationRoute(req: IncomingMessage, res: ServerResponse) {
    const parsed = parseOrganisationPath(req.url || '')
    if (!parsed?.sraId) {
      res.statusCode = 400
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'SRA id required' }))
      return
    }

    if (parsed.subpath === 'comments') {
      if (req.method === 'GET') {
        await handleListComments(res, parsed.sraId)
        return
      }
      if (req.method === 'POST') {
        await handlePostComment(req, res, parsed.sraId)
        return
      }
      res.statusCode = 405
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }

    if (parsed.subpath !== '') {
      res.statusCode = 404
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'Not found' }))
      return
    }

    if (req.method !== 'GET') {
      res.statusCode = 405
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }

    await handleGetOrganisation(res, parsed.sraId)
  }

  async function handleStatus(_req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json')
    if (!databaseUrl) {
      res.statusCode = 200
      res.end(JSON.stringify({ configured: false, reachable: false, error: 'DATABASE_URL not set' }))
      return
    }
    try {
      const r = await queryWithRetry<{ rows: { n: string }[] }>(
        'SELECT count(*)::text AS n FROM sra_organisations',
        [],
      )
      res.statusCode = 200
      res.end(
        JSON.stringify({
          configured: true,
          reachable: true,
          total: Number(r.rows[0]?.n || 0),
        }),
      )
    } catch (err) {
      res.statusCode = 200
      res.end(
        JSON.stringify({
          configured: true,
          reachable: false,
          error: err instanceof Error ? err.message : 'db error',
        }),
      )
    }
  }

  async function handleGetOrganisation(res: ServerResponse, sraId: string) {
    res.setHeader('Content-Type', 'application/json')
    if (!sraId) {
      res.statusCode = 400
      res.end(JSON.stringify({ error: 'SRA id required' }))
      return
    }
    if (!databaseUrl) {
      res.statusCode = 503
      res.end(JSON.stringify({ error: 'DATABASE_URL not set' }))
      return
    }

    try {
      const result = await queryWithRetry<{ rows: Record<string, unknown>[] }>(
        `
        SELECT
          sra_id,
          COALESCE(NULLIF(display_name, ''), NULLIF(business_name, ''), NULLIF(organisation_name, ''), 'SRA organisation') AS name,
          COALESCE(business_name, '') AS business_name,
          COALESCE(organisation_name, '') AS organisation_name,
          COALESCE(city, '') AS city,
          COALESCE(postcode, '') AS postcode,
          COALESCE(county, '') AS county,
          COALESCE(country, '') AS country,
          COALESCE(phone, '') AS phone,
          COALESCE(email, '') AS email,
          COALESCE(website, '') AS website,
          COALESCE(sra_profile_url, '') AS profile_url,
          COALESCE(work_area::text, '[]') AS work_area,
          COALESCE(authorisation_status, '') AS authorisation_status
        FROM sra_organisations
        WHERE sra_id = $1
        LIMIT 1
      `,
        [sraId],
      )
      const row = result.rows[0]
      if (!row) {
        res.statusCode = 404
        res.end(JSON.stringify({ error: 'Organisation not found' }))
        return
      }
      res.statusCode = 200
      res.end(
        JSON.stringify({
          organisation: {
            sraId: row.sra_id,
            name: row.name,
            businessName: row.business_name,
            organisationName: row.organisation_name,
            city: row.city,
            postcode: row.postcode,
            county: row.county,
            country: row.country,
            phone: row.phone,
            email: row.email,
            website: row.website,
            profileUrl: row.profile_url,
            workArea: row.work_area,
            authorisationStatus: row.authorisation_status,
          },
        }),
      )
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'lookup failed',
        }),
      )
    }
  }

  async function handleSearch(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end(JSON.stringify({ error: 'Method not allowed' }))
      return
    }
    if (!databaseUrl) {
      res.statusCode = 503
      res.end(JSON.stringify({ hits: [], error: 'DATABASE_URL not set' }))
      return
    }

    try {
      const body = JSON.parse(await readBody(req)) as {
        locationHint?: string
        matterType?: string
        query?: string
        limit?: number
        wantCar?: boolean
        wantConsumer?: boolean
        wantHousing?: boolean
        wantEmployment?: boolean
        wantImmigration?: boolean
      }
      const limit = Math.min(Math.max(Number(body.limit) || 5, 1), 12)
      const hint = (body.locationHint || '').trim()
      const matter = (body.matterType || '').toLowerCase()
      const query = (body.query || '').toLowerCase()
      const wantImmigration =
        body.wantImmigration ??
        (matter === 'immigration' ||
          /\bilr\b|visa|asylum|home office|deport|immigration|settlement/.test(query))
      const wantConsumer =
        body.wantConsumer ??
        (matter === 'consumer' ||
          /\bconsumer\b|refund|faulty|warranty|trader|goods|guarantee/.test(query))
      const wantCar =
        body.wantCar ??
        /\bcar\b|vehicle|dealer|garage|mot\b|battery|fault codes?|used car|motor\b/.test(query)
      const wantHousing =
        body.wantHousing ??
        (matter === 'housing' || /landlord|tenant|evict|homeless|disrepair|mould|deposit/.test(query))
      const wantEmployment =
        body.wantEmployment ??
        (matter === 'employment' || /employer|dismiss|fired|wages|tribunal|redundan/.test(query))

      const london = /\blondon\b/i.test(hint)
      const cityNeedle = hint.replace(/[^a-zA-Z\s]/g, ' ').trim()
      const postcodeArea =
        hint.toUpperCase().match(/\b([A-Z]{1,2}\d{1,2}[A-Z]?)\b/)?.[1] || null
      const minScore = wantConsumer || wantCar ? 18 : wantImmigration ? 16 : 12

      // Matter-tight ranking: require declared SRA work areas, not loose substring hits on "car".
      const sql = `
        SELECT * FROM (
          SELECT
            sra_id,
            COALESCE(NULLIF(display_name, ''), NULLIF(business_name, ''), NULLIF(organisation_name, ''), 'SRA organisation') AS name,
            COALESCE(city, '') AS city,
            COALESCE(postcode, '') AS postcode,
            COALESCE(phone, '') AS phone,
            COALESCE(website, '') AS website,
            COALESCE(sra_profile_url, '') AS profile_url,
            COALESCE(work_area::text, '') AS work_area,
            CASE
              WHEN jsonb_typeof(work_area) = 'array' THEN jsonb_array_length(work_area)
              ELSE 0
            END AS work_area_count,
            (
              CASE WHEN $1::boolean AND work_area::text ILIKE '%Immigration%' THEN 24 ELSE 0 END
              + CASE WHEN $6::boolean AND work_area::text ILIKE '%Consumer%' THEN 28 ELSE 0 END
              + CASE WHEN $9::boolean AND work_area::text ILIKE '%Consumer%' THEN 8 ELSE 0 END
              + CASE WHEN $6::boolean AND work_area::text ILIKE '%Litigation%' THEN 8 ELSE 0 END
              + CASE WHEN $9::boolean AND (
                search_text ILIKE '%motor%' OR search_text ILIKE '%vehicle%'
                OR search_text ILIKE '%trader%' OR search_text ILIKE '%sale of goods%'
                OR business_name ILIKE '%motor%'
              ) THEN 10 ELSE 0 END
              + CASE WHEN $7::boolean AND (
                work_area::text ILIKE '%Housing%' OR work_area::text ILIKE '%Landlord%'
                OR work_area::text ILIKE '%Tenant%'
                OR work_area::text ILIKE '%Property - Residential%'
                OR work_area::text ILIKE '%Property%'
              ) THEN 24 ELSE 0 END
              + CASE WHEN $8::boolean AND work_area::text ILIKE '%Employment%' THEN 24 ELSE 0 END
              + CASE WHEN $2::boolean AND postcode ~* '^(E|EC|N|NW|SE|SW|W|WC)[0-9]' THEN 12 ELSE 0 END
              + CASE WHEN $2::boolean AND postcode ~* '^(BR|CR|DA|EN|HA|IG|KT|RM|SM|TW|UB|WD)[0-9]' THEN 8 ELSE 0 END
              + CASE WHEN $3::text <> '' AND city ILIKE '%' || $3 || '%' THEN 12 ELSE 0 END
              + CASE WHEN $4::text IS NOT NULL AND upper(postcode) LIKE $4 || '%' THEN 14 ELSE 0 END
              + CASE WHEN COALESCE(phone, '') <> '' THEN 2 ELSE 0 END
              + CASE WHEN authorisation_status IS NULL OR authorisation_status ILIKE '%authoris%' THEN 1 ELSE 0 END
              - CASE WHEN NOT $1::boolean AND work_area::text ILIKE '%Immigration%' THEN 14 ELSE 0 END
              - CASE WHEN $6::boolean AND work_area::text NOT ILIKE '%Consumer%' THEN 20 ELSE 0 END
              - CASE WHEN $9::boolean AND work_area::text ILIKE '%Personal Injury%' AND work_area::text NOT ILIKE '%Litigation%' THEN 14 ELSE 0 END
            )::int AS score
          FROM sra_organisations
          WHERE
            ($1::boolean AND work_area::text ILIKE '%Immigration%')
            OR ($6::boolean AND work_area::text ILIKE '%Consumer%')
            OR ($7::boolean AND (
              work_area::text ILIKE '%Housing%'
              OR work_area::text ILIKE '%Landlord%'
              OR work_area::text ILIKE '%Tenant%'
              OR work_area::text ILIKE '%Property - Residential%'
              OR work_area::text ILIKE '%Property%'
            ))
            OR ($8::boolean AND work_area::text ILIKE '%Employment%')
            OR ($3::text <> '' AND city ILIKE '%' || $3 || '%')
            OR ($4::text IS NOT NULL AND upper(postcode) LIKE $4 || '%')
        ) ranked
        WHERE score >= $10::int
        ORDER BY score DESC,
          work_area_count ASC,
          CASE WHEN COALESCE(phone, '') <> '' THEN 0 ELSE 1 END,
          name ASC
        LIMIT $5
      `

      const result = await queryWithRetry<{ rows: Record<string, unknown>[] }>(sql, [
        wantImmigration,
        london,
        london ? '' : cityNeedle.slice(0, 40),
        postcodeArea,
        limit,
        wantConsumer,
        wantHousing,
        wantEmployment,
        wantCar,
        minScore,
      ])

      // If immigration+london returned nothing useful, broaden to immigration nationwide
      let rows = result.rows
      if (rows.length === 0 && wantImmigration) {
        const fallback = await queryWithRetry<{ rows: Record<string, unknown>[] }>(
          `
          SELECT
            sra_id,
            COALESCE(NULLIF(display_name, ''), NULLIF(business_name, ''), 'SRA organisation') AS name,
            COALESCE(city, '') AS city,
            COALESCE(postcode, '') AS postcode,
            COALESCE(phone, '') AS phone,
            COALESCE(website, '') AS website,
            COALESCE(sra_profile_url, '') AS profile_url,
            COALESCE(work_area::text, '') AS work_area,
            5::int AS score
          FROM sra_organisations
          WHERE work_area::text ILIKE '%Immigration%'
          ORDER BY display_name ASC NULLS LAST
          LIMIT $1
        `,
          [limit],
        )
        rows = fallback.rows
      }

      if (rows.length === 0 && wantConsumer) {
        const fallback = await queryWithRetry<{ rows: Record<string, unknown>[] }>(
          `
          SELECT
            sra_id,
            COALESCE(NULLIF(display_name, ''), NULLIF(business_name, ''), 'SRA organisation') AS name,
            COALESCE(city, '') AS city,
            COALESCE(postcode, '') AS postcode,
            COALESCE(phone, '') AS phone,
            COALESCE(website, '') AS website,
            COALESCE(sra_profile_url, '') AS profile_url,
            COALESCE(work_area::text, '') AS work_area,
            (
              20
              + CASE WHEN $2::boolean AND (
                search_text ILIKE '%motor%' OR search_text ILIKE '%vehicle%'
                OR search_text ILIKE '%trader%' OR business_name ILIKE '%motor%'
              ) THEN 8 ELSE 0 END
            )::int AS score
          FROM sra_organisations
          WHERE work_area::text ILIKE '%Consumer%'
          ORDER BY score DESC, name ASC NULLS LAST
          LIMIT $1
        `,
          [limit, wantCar],
        )
        rows = fallback.rows
      }

      res.statusCode = 200
      res.end(
        JSON.stringify({
          hits: rows.map((r) => ({
            sraId: r.sra_id,
            name: r.name,
            city: r.city,
            postcode: r.postcode,
            phone: r.phone,
            website: r.website,
            profileUrl: r.profile_url,
            workArea: r.work_area,
            score: Number(r.score) || 0,
          })),
        }),
      )
    } catch (err) {
      res.statusCode = 500
      res.end(
        JSON.stringify({
          hits: [],
          error: err instanceof Error ? err.message : 'search failed',
        }),
      )
    }
  }

  const mount = (server: { middlewares: { use: Function } }) => {
    server.middlewares.use('/api/sra/status', (req: IncomingMessage, res: ServerResponse) => {
      void handleStatus(req, res)
    })
    server.middlewares.use('/api/sra/search', (req: IncomingMessage, res: ServerResponse) => {
      void handleSearch(req, res)
    })
    server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
      if (req.url?.startsWith('/api/sra/organisation/')) {
        void handleOrganisationRoute(req, res)
        return
      }
      next()
    })
  }

  return {
    name: 'sra-live-api',
    configureServer(server) {
      mount(server)
    },
    configurePreviewServer(server) {
      mount(server)
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), openRouterPlugin(mode), sraSearchPlugin(mode)],
}))
