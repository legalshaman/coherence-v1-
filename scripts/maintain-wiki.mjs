#!/usr/bin/env node
/**
 * Karpathy compound-knowledge loop: index catalogues → enrich OSLAW pathways → compile wiki.
 *
 * Usage:
 *   node scripts/maintain-wiki.mjs                    # full loop (index all + compile all)
 *   node scripts/maintain-wiki.mjs --domain consumer  # one domain
 *   node scripts/maintain-wiki.mjs --skip-index       # compile only (catalogues already fresh)
 *   node scripts/maintain-wiki.mjs --llm              # LLM-enrich OSLAW when OPENROUTER_API_KEY set
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

function run(cmd, args) {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: false })
  if (r.status !== 0) {
    console.error(`Failed: ${cmd} ${args.join(' ')}`)
    process.exit(r.status ?? 1)
  }
}

function parseArgs(argv) {
  const skipIndex = argv.includes('--skip-index')
  const useLlm = argv.includes('--llm')
  const i = argv.indexOf('--domain')
  const domain = i >= 0 ? argv[i + 1] : ''
  return { skipIndex, useLlm, domain }
}

const { skipIndex, useLlm, domain } = parseArgs(process.argv.slice(2))

if (!skipIndex) {
  run('node', ['scripts/index-knowledge.mjs', '--all'])
}

const compileArgs = domain
  ? ['scripts/compile-domain-wiki.mjs', '--domain', domain]
  : ['scripts/compile-domain-wiki.mjs', '--all']
if (useLlm) compileArgs.push('--llm')

run('node', compileArgs)

if (!domain) {
  run('node', ['scripts/compile-domain-wiki.mjs', '--check', '--all'])
}

console.log('\nWiki maintain complete.')
