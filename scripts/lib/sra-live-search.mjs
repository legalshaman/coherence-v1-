/**
 * Live SRA organisation search against synced Postgres (sra_organisations).
 * Used by HelpMatchAgent and Vite /api/sra/* middleware.
 */
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { fileURLToPath } from 'node:url'

const __dir = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dir, '../..')

function loadEnvFile() {
  const envPath = path.join(ROOT, '.env')
  const out = {}
  if (!fs.existsSync(envPath)) return out
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (!m) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    out[m[1]] = v
  }
  return out
}

const envFile = loadEnvFile()

export function databaseUrl() {
  return (
    process.env.DATABASE_URL ||
    process.env.DATA_DATABASE_URL ||
    envFile.DATABASE_URL ||
    envFile.DATA_DATABASE_URL ||
    ''
  )
}

let pool = null

function resetPool() {
  if (pool) {
    void pool.end().catch(() => {})
    pool = null
  }
}

function getPool() {
  const url = databaseUrl()
  if (!url) return null
  if (!pool) {
    pool = new pg.Pool({
      connectionString: url,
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

async function queryWithRetry(sql, params = []) {
  const p = getPool()
  if (!p) throw new Error('DATABASE_URL not set')
  try {
    return await p.query(sql, params)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/terminated unexpectedly|ECONNRESET|connection|ECONNREFUSED/i.test(msg)) {
      resetPool()
      const p2 = getPool()
      if (!p2) throw err
      return await p2.query(sql, params)
    }
    throw err
  }
}

/**
 * @param {{
 *   locationHint?: string,
 *   matterType?: string,
 *   query?: string,
 *   limit?: number,
 *   wantCar?: boolean,
 *   wantConsumer?: boolean,
 *   wantHousing?: boolean,
 *   wantEmployment?: boolean,
 *   wantImmigration?: boolean,
 *   wantMotoring?: boolean,
 *   taxonomySlug?: string,
 * }} body
 */
export function resolveSearchFlags(body = {}) {
  const query = String(body.query || '').toLowerCase()
  const slug = String(body.taxonomySlug || '').toLowerCase()
  const pcn =
    slug === 'parking_pcn' ||
    /\bpcns?\b/.test(query) ||
    /\bpenalty charge/.test(query) ||
    (/\b(parking ticket|parking fine)\b/.test(query) &&
      /\b(council|appeal|permit|tribunal)\b/.test(query))
  if (pcn) {
    return {
      wantImmigration: false,
      wantConsumer: true,
      wantCar: false,
      wantHousing: false,
      wantEmployment: false,
      wantMotoring: true,
      matter: 'consumer',
      query,
      taxonomySlug: slug || 'parking_pcn',
    }
  }
  if (slug === 'criminal_defence' || String(body.matterType || '').toLowerCase() === 'crime') {
    return {
      wantImmigration: false,
      wantConsumer: false,
      wantCar: false,
      wantHousing: false,
      wantEmployment: false,
      wantMotoring: true,
      matter: 'crime',
      query,
      taxonomySlug: slug || 'criminal_defence',
    }
  }
  if (slug === 'consumer_vehicle_repair') {
    return {
      wantImmigration: false,
      wantConsumer: true,
      wantCar: true,
      wantHousing: false,
      wantEmployment: false,
      wantMotoring: false,
      matter: 'consumer',
      query,
      taxonomySlug: slug,
    }
  }
  if (slug === 'housing' || slug === 'neighbour_dispute') {
    return {
      wantImmigration: false,
      wantConsumer: false,
      wantCar: false,
      wantHousing: true,
      wantEmployment: false,
      wantMotoring: false,
      matter: 'housing',
      query,
      taxonomySlug: slug,
    }
  }
  if (slug === 'employment') {
    return {
      wantImmigration: false,
      wantConsumer: false,
      wantCar: false,
      wantHousing: false,
      wantEmployment: true,
      wantMotoring: false,
      matter: 'employment',
      query,
      taxonomySlug: slug,
    }
  }

  const matter = String(body.matterType || '').toLowerCase()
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
    /\b(dealer|garage|mot\b|battery|fault codes?|used car|motor ombudsman)\b/.test(query)
  const wantHousing =
    body.wantHousing ??
    (matter === 'housing' ||
      matter === 'conveyancing' ||
      /landlord|tenant|evict|homeless|disrepair|mould|deposit|neighbour|driveway|boundary|planning|property/.test(
        query,
      ))
  const wantEmployment =
    body.wantEmployment ??
    (matter === 'employment' ||
      /\b(unfair dismiss|sacked|fired|redundan|acas|grievance|unpaid wages|employment tribunal)\b/.test(
        query,
      ))
  return {
    wantImmigration,
    wantConsumer,
    wantCar,
    wantHousing,
    wantEmployment,
    wantMotoring: Boolean(body.wantMotoring),
    matter,
    query,
    taxonomySlug: slug || null,
  }
}

/**
 * @returns {Promise<{ configured: boolean, reachable: boolean, total?: number, error?: string }>}
 */
export async function sraDbStatus() {
  const url = databaseUrl()
  if (!url) return { configured: false, reachable: false, error: 'DATABASE_URL not set' }
  try {
    const result = await queryWithRetry('SELECT count(*)::text AS n FROM sra_organisations', [])
    return {
      configured: true,
      reachable: true,
      total: Number(result.rows[0]?.n || 0),
    }
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      error: err instanceof Error ? err.message : 'status failed',
    }
  }
}

/**
 * Matter-aware live SRA register search.
 * @returns {Promise<{ hits: object[], error?: string }>}
 */
export async function searchSraOrganisations(body = {}) {
  const url = databaseUrl()
  if (!url) return { hits: [], error: 'DATABASE_URL not set' }

  try {
    const limit = Math.min(Math.max(Number(body.limit) || 5, 1), 12)
    const hint = String(body.locationHint || '').trim()
    const flags = resolveSearchFlags(body)
    const {
      wantImmigration,
      wantConsumer,
      wantCar,
      wantHousing,
      wantEmployment,
      wantMotoring,
    } = flags

    const london = /\blondon\b/i.test(hint)
    const cityNeedle = hint.replace(/[^a-zA-Z\s]/g, ' ').trim()
    const postcodeArea = hint.toUpperCase().match(/\b([A-Z]{1,2}\d{1,2}[A-Z]?)\b/)?.[1] || null
    const minScore = wantMotoring ? 16 : wantConsumer || wantCar ? 18 : wantImmigration ? 16 : 12;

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
            + CASE WHEN $6::boolean AND NOT $11::boolean AND work_area::text ILIKE '%Consumer%' THEN 28 ELSE 0 END
            + CASE WHEN $9::boolean AND work_area::text ILIKE '%Consumer%' THEN 8 ELSE 0 END
            + CASE WHEN $6::boolean AND work_area::text ILIKE '%Litigation%' THEN 8 ELSE 0 END
            + CASE WHEN $9::boolean AND (
              search_text ILIKE '%motor%' OR search_text ILIKE '%vehicle%'
              OR search_text ILIKE '%trader%' OR search_text ILIKE '%sale of goods%'
              OR business_name ILIKE '%motor%'
            ) THEN 10 ELSE 0 END
            + CASE WHEN $7::boolean AND (
              work_area::text ILIKE '%Housing%'
              OR work_area::text ILIKE '%Landlord%'
              OR work_area::text ILIKE '%Tenant%'
              OR work_area::text ILIKE '%Property - Residential%'
              OR work_area::text ILIKE '%Property%'
            ) THEN 24 ELSE 0 END
            + CASE WHEN $8::boolean AND work_area::text ILIKE '%Employment%' THEN 24 ELSE 0 END
            + CASE WHEN $11::boolean AND (
              work_area::text ILIKE '%Motoring%'
              OR work_area::text ILIKE '%Crime%'
              OR search_text ILIKE '%road traffic%'
              OR search_text ILIKE '%parking ticket%'
              OR search_text ILIKE '%pcn%'
            ) THEN 32 ELSE 0 END
            + CASE WHEN $11::boolean AND work_area::text ILIKE '%Consumer%' THEN 12 ELSE 0 END
            + CASE WHEN $2::boolean AND postcode ~* '^(E|EC|N|NW|SE|SW|W|WC)[0-9]' THEN 12 ELSE 0 END
            + CASE WHEN $2::boolean AND postcode ~* '^(BR|CR|DA|EN|HA|IG|KT|RM|SM|TW|UB|WD)[0-9]' THEN 8 ELSE 0 END
            + CASE WHEN $3::text <> '' AND city ILIKE '%' || $3 || '%' THEN 12 ELSE 0 END
            + CASE WHEN $4::text IS NOT NULL AND upper(postcode) LIKE $4 || '%' THEN 14 ELSE 0 END
            + CASE WHEN COALESCE(phone, '') <> '' THEN 2 ELSE 0 END
            + CASE WHEN authorisation_status IS NULL OR authorisation_status ILIKE '%authoris%' THEN 1 ELSE 0 END
            - CASE WHEN NOT $1::boolean AND work_area::text ILIKE '%Immigration%' THEN 14 ELSE 0 END
            - CASE WHEN $6::boolean AND NOT $11::boolean AND work_area::text NOT ILIKE '%Consumer%' THEN 20 ELSE 0 END
            - CASE WHEN $11::boolean AND work_area::text ILIKE '%Employment%' THEN 30 ELSE 0 END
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
          OR ($11::boolean AND (
            work_area::text ILIKE '%Motoring%'
            OR work_area::text ILIKE '%Crime%'
            OR work_area::text ILIKE '%Consumer%'
            OR search_text ILIKE '%road traffic%'
            OR search_text ILIKE '%parking ticket%'
          ))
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

    const result = await queryWithRetry(sql, [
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
      wantMotoring,
    ])

    let rows = result.rows

    if (rows.length === 0 && wantImmigration) {
      const fallback = await queryWithRetry(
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

    if (rows.length === 0 && wantMotoring) {
      const fallback = await queryWithRetry(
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
            CASE
              WHEN work_area::text ILIKE '%Motoring%' THEN 28
              WHEN work_area::text ILIKE '%Crime%' THEN 22
              WHEN search_text ILIKE '%road traffic%' THEN 20
              ELSE 16
            END
          )::int AS score
        FROM sra_organisations
        WHERE
          work_area::text ILIKE '%Motoring%'
          OR work_area::text ILIKE '%Crime%'
          OR search_text ILIKE '%road traffic%'
          OR search_text ILIKE '%parking ticket%'
        ORDER BY score DESC, name ASC NULLS LAST
        LIMIT $1
      `,
        [limit],
      )
      rows = fallback.rows
    }

    if (rows.length === 0 && wantConsumer) {
      const fallback = await queryWithRetry(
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

    if (rows.length === 0 && wantHousing) {
      const fallback = await queryWithRetry(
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
          12::int AS score
        FROM sra_organisations
        WHERE
          work_area::text ILIKE '%Property - Residential%'
          OR work_area::text ILIKE '%Housing%'
          OR work_area::text ILIKE '%Landlord%'
        ORDER BY name ASC NULLS LAST
        LIMIT $1
      `,
        [limit],
      )
      rows = fallback.rows
    }

    return {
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
    }
  } catch (err) {
    return {
      hits: [],
      error: err instanceof Error ? err.message : 'search failed',
    }
  }
}

export { queryWithRetry, getPool, resetPool, databaseUrl as getDatabaseUrl }
