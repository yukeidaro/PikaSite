import { text, type Lang } from './types'
import type { Position } from 'geojson'

export function coordinates([lon, lat]: Position, lang: Lang): string {
  return lang === 'ja' ? `緯度 ${lat.toFixed(6)}、経度 ${lon.toFixed(6)}` : `Latitude ${lat.toFixed(6)}, longitude ${lon.toFixed(6)}`
}

export function planSummary(value: string, limit = 120): { summary: string; shortened: boolean } {
  const compact = value.replace(/\s+/g, ' ').trim()
  return { summary: compact.length > limit ? `${compact.slice(0, limit)}…` : compact, shortened: compact.length > limit }
}

export function jstDate(value: string | undefined, lang: Lang = 'en'): string {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return new Intl.DateTimeFormat(lang === 'ja' ? 'ja-JP' : 'en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date).replaceAll('/', '-')
}

export function depthRange(lower: number | null, upper: number | null, lang: Lang) {
  if (lower === null) return '—'
  const metres = (n: number) => Number(n.toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + ' m'
  const low = metres(lower)
  if (upper === lower) return low
  if (upper === null) return text(low + '以上', low + ' or more')[lang]
  return text(low + '以上 ' + metres(upper) + '未満', low + ' to under ' + metres(upper))[lang]
}
