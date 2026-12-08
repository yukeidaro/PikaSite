import { readFileSync } from 'node:fs'
import { loadConfigFromFile, type Plugin } from 'vite'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllEnvs())

it.each(['development', 'preview', 'build'])('shares the configured connect sources with the HTML policy in %s', async mode => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://backend.invalid/path')
  vi.stubEnv('VITE_VOICE_API_URL', 'https://voice.invalid/api')
  const result = await loadConfigFromFile({command:mode === 'build' ? 'build' : 'serve', mode:mode === 'development' ? 'development' : 'production', isPreview:mode === 'preview'})
  const config = result!.config
  const header = String(config.server?.headers?.['Content-Security-Policy'])
  expect(config.preview?.headers?.['Content-Security-Policy']).toBe(header)
  const plugin = config.plugins?.flat().find(p => (p as Plugin)?.name === 'workspace-csp') as Plugin
  const transform = plugin.transformIndexHtml as (html: string) => string
  const page = transform(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))
  const meta = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
  expect(meta).toBeDefined()
  expect(header).toBe(meta + "; frame-ancestors 'none'")
  const connect = meta!.split('; ').find(d => d.startsWith('connect-src '))!.split(' ')
  expect(connect).toEqual(expect.arrayContaining(['https://backend.invalid', 'https://voice.invalid', 'https://cyberjapandata.gsi.go.jp', 'https://disaportaldata.gsi.go.jp']))
  expect(meta!.includes("'nonce-")).toBe(mode === 'development')
})
