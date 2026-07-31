import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage, ServerResponse } from 'node:http'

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
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), openRouterPlugin(mode)],
}))
