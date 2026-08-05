#!/usr/bin/env node
/** Back-compat wrapper → index-knowledge --collection uk-visas-immigration */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const r = spawnSync(
  process.execPath,
  [path.join(__dirname, 'index-knowledge.mjs'), '--collection', 'uk-visas-immigration'],
  { stdio: 'inherit' },
)
process.exit(r.status ?? 1)
