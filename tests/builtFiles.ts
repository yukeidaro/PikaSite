import type { Page } from '@playwright/test'

/**
 * Built files are named by hash only (vite.config.ts), so a test cannot block one by name.
 * This finds, on the site under test, the one script that contains every given piece of code.
 */
export async function builtFile(page: Page, ...parts: string[]) {
  const base = new URL('/', process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5191')
  const read = async (path: string) => {
    const reply = await page.request.get(new URL(path, base).href)
    return reply.ok() ? reply.text() : ''
  }
  const names = (text: string) => [...text.matchAll(/(?:assets\/|\.\/)([\w-]+\.js)\b/g)].map(match => match[1])
  const seen = new Map<string, string>()
  let next = names(await read('/'))
  while (next.length) {
    const fresh = [...new Set(next)].filter(name => !seen.has(name))
    const texts = await Promise.all(fresh.map(name => read(`/assets/${name}`)))
    fresh.forEach((name, index) => seen.set(name, texts[index]))
    next = texts.flatMap(names)
  }
  const found = [...seen].filter(([, text]) => parts.every(part => text.includes(part))).map(([name]) => name)
  if (found.length !== 1) throw new Error(`Expected one built file with ${parts.join(', ')}, found ${found.length}: ${found.join(', ')}`)
  return found[0]
}
