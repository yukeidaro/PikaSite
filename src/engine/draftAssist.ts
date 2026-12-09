import type { Lang } from '../types'
import type { draftFacts } from './draft'

export type DraftRequest = {
  lang: Lang
  draft: string
  selectionStart: number
  selectionEnd: number
  selectedText: string
  instruction: string
  facts: ReturnType<typeof draftFacts>
}
export type Proposal = { replacement: string; note?: string }

export async function requestRevision(url: string, request: DraftRequest, signal: AbortSignal, send = fetch): Promise<Proposal> {
  const response = await send(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  })
  if (response.status !== 200) throw Error('Request failed')
  const data = await response.json()
  if (typeof data?.replacement !== 'string' || (data.note !== undefined && typeof data.note !== 'string') ||
      data.replacement.length + (data.note?.length ?? 0) > 4000) throw Error('Invalid revision')
  return { replacement: data.replacement, note: data.note }
}
