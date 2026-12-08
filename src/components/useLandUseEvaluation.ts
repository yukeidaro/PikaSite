import { useEffect, useState } from 'react'
import { loadLandUse } from '../data'
import { landUseData, type LandResult } from '../engine/landUseData'
import type { Site } from '../types'

const loading: LandResult = { state: 'loading' }
const failed: LandResult = { state: 'failed' }

export function useLandUseEvaluation(site: Site | null, code: string | undefined, retry: number) {
  const parcel = site?.polygon
  const [loaded, setLoaded] = useState<{ parcel: typeof parcel; code: string; retry: number; result: LandResult }>()
  useEffect(() => {
    if (!parcel || !code) return
    let active = true
    async function measure(): Promise<LandResult> {
      const data = await loadLandUse(code!)
      if (!active || !data) return { state: 'missing' }
      const result = landUseData(parcel!, data)
      return result.state === 'ready' ? {...result,retrievedAt:data.retrievedAt} : result
    }
    void measure().catch(() => failed).then(result => {
      if (active) setLoaded({ parcel, code, retry, result })
    })
    return () => { active = false }
  }, [parcel, code, retry])
  if (!code) return failed
  if (loaded?.parcel === parcel && loaded?.code === code && loaded.retry === retry) return loaded.result
  return loading
}
