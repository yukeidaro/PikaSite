import { useEffect, useState } from 'react'
import type { MunicipalData, Site } from '../types'
import { dataUrl } from '../data'
import { isInzai } from '../engine/inquiryState'
import { isRecord } from '../validation'

const isWebUrl = (value: unknown) => typeof value === 'string' && /^https?:\/\//.test(value)
const hasSources = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(source =>
  isRecord(source) && isWebUrl(source.url) && typeof source.title === 'string' && typeof source.retrievedAt === 'string'
  && typeof source.section === 'string' && Array.isArray(source.quotes) && source.quotes.every(quote => typeof quote === 'string'))

function isMunicipalData(value: unknown): value is MunicipalData {
  return isRecord(value) && typeof value.municipality === 'string' && typeof value.retrievedAt === 'string'
    && Array.isArray(value.offices) && value.offices.every(office => isRecord(office) && typeof office.id === 'string'
      && typeof office.name === 'string' && typeof office.division === 'string' && isWebUrl(office.url) && hasSources(office.sources))
    && Array.isArray(value.rules) && value.rules.every(rule => isRecord(rule) && typeof rule.id === 'string' && isRecord(rule.excerpt)
      && typeof rule.excerpt.ja === 'string' && typeof rule.excerpt.en === 'string' && hasSources(rule.sources))
}

export function useMunicipalData(site: Site | null) {
  const [data, setData] = useState<MunicipalData | null>(null)
  const [error, setError] = useState(false)
  const [revision,setRevision] = useState(0)
  const inzai = site ? isInzai(site) : false
  useEffect(() => {
    if (!inzai) return
    const controller = new AbortController()
    fetch(dataUrl('municipal/inzai.json'), { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(`Municipal sources HTTP ${response.status}`)
      const value: unknown = await response.json()
      if (!isMunicipalData(value)) throw new Error('Invalid or outdated municipal excerpts')
      if (!controller.signal.aborted) { setData(value); setError(false) }
    }).catch(() => { if (!controller.signal.aborted) { setData(null); setError(true) } })
    return () => controller.abort()
  }, [inzai,revision])
  return { data: inzai ? data : null, error: inzai && error, loading:inzai && !data && !error,
    retry:()=>{setError(false);setRevision(n=>n+1)} }
}
