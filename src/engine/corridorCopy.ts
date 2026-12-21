import copyUrl from './corridorCopy.json?url&no-inline'
import type { Lang } from '../types'

type Copy = typeof import('./corridorCopy.json')
export function loadCorridorCopy() {
  return fetch(copyUrl).then(async response => {
    if (!response.ok) throw new Error(`Corridor language file HTTP ${response.status}`)
    const copy = await response.json() as Copy
    return (key: keyof Copy, lang: Lang, value?: number) => {
      const label = copy[key][lang === 'ja' ? 0 : 1]
      return value === undefined ? label : label.replace('{n}', String(value))
    }
  })
}
export type TranslateCorridor = Awaited<ReturnType<typeof loadCorridorCopy>>
