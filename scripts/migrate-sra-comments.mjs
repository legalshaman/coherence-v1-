#!/usr/bin/env node
/**
 * Create sra_organisation_comments table in Postgres (DATABASE_URL).
 * Safe to run repeatedly.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sqlPath = path.join(__dirname, 'sql', 'sra-organisation-comments.sql')

const databaseUrl = process.env.DATABASE_URL || process.env.DATA_DATABASE_URL
if (!databaseUrl) {
  console.error('Set DATABASE_URL (e.g. postgresql://postgres:postgres@localhost:5432/legal_shaman)')
  process.exit(1)
}

const sql = fs.readFileSync(sqlPath, 'utf8')
const pool = new pg.Pool({ connectionString: databaseUrl })

try {
  await pool.query(sql)
  const count = await pool.query('SELECT count(*)::int AS n FROM sra_organisation_comments')
  console.log(`sra_organisation_comments ready (${count.rows[0]?.n ?? 0} rows)`)
} finally {
  await pool.end()
}
