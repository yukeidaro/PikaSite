import { useEffect, useState } from 'react'
import { loadPlanning } from '../data'
import { planningData, type PlanningResult } from '../engine/planningData'
import type { Site } from '../types'

const loading: PlanningResult = { state: 'loading' }
const failed: PlanningResult = { state: 'failed' }

export function usePlanningEvaluation(site: Site | null, retry: number, resolving: boolean, checkResidences = false) {
  const parcel = site?.polygon
  const code = site?.municipalityCode
  const [loaded, setLoaded] = useState<{ parcel: typeof parcel; code: string; retry: number; checkResidences: boolean; result: PlanningResult }>()
  useEffect(() => {
    if (!parcel || !code) return
    let active = true
    async function measure(): Promise<PlanningResult> {
      const data = await loadPlanning(code!)
      if (!active || !data) return { state: 'missing' }
      const result = planningData(parcel!, data.file, data.available, checkResidences)
      return result.state === 'ready' ? { ...result, retrievedAt: data.retrievedAt } : result
    }
    void measure().catch(() => failed).then(result => {
      if (active) setLoaded({ parcel, code, retry, checkResidences, result })
    })
    return () => { active = false }
  }, [parcel, code, retry, checkResidences])
  if (!code) return resolving ? loading : failed
  if (loaded?.parcel === parcel && loaded?.code === code && loaded.retry === retry && loaded.checkResidences === checkResidences) return loaded.result
  return loading
}
