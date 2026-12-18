import { useEffect, useState } from 'react'
import type { ForestResult } from '../engine/forest'
import type { Site } from '../types'

/** Keep reference geometry out of saved projects and avoid downloading it on the landing map. */
export function useSurveyForest(parcel:Site['polygon'] | undefined, code:string | undefined, retry:number):ForestResult | undefined {
  const [loaded,setLoaded] = useState<{parcel:typeof parcel;code:string;retry:number;result:ForestResult}>()
  useEffect(()=>{
    if (!parcel || !code) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
    void import('../engine/forest').then(m=>m.loadForest(parcel,code,signal))
      .catch(():ForestResult=>({state:'failed'})).then(result=>{
        if (!controller.signal.aborted) setLoaded({parcel,code,retry,result})
      })
    return ()=>controller.abort()
  },[parcel,code,retry])
  if (!parcel) return
  if (!code) return {state:'unknown'}
  if (loaded?.parcel===parcel && loaded.code===code && loaded.retry===retry) return loaded.result
  return {state:'loading'}
}
