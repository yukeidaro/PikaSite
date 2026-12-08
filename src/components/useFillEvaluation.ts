import { useEffect, useState } from 'react'
import { fillPrefecture, loadFill } from '../data'
import { fillRegulation, type FillResult } from '../engine/fillRegulation'
import { addressRegion, sitePlace } from '../engine/addressLots'
import type { Site } from '../types'

export function useFillEvaluation(site:Site|null,enabled:boolean,retry:number) {
  const parcel = site?.polygon, code = site?.municipalityCode
  const address = site ? [sitePlace(site,'ja'),site.municipality?.ja,site.location.ja].find(a=>a && fillPrefecture(undefined,a)) ?? '' : ''
  const pp = fillPrefecture(code,address)
  const [loaded,setLoaded] = useState<{parcel:typeof parcel;address:string;code:typeof code;retry:number;result:FillResult}>()
  useEffect(()=>{
    if (!parcel || !enabled) return
    let active = true
    async function measure():Promise<FillResult> {
      if (!pp || !parcel) return {state:'failed'}
      const data = await loadFill(pp,code)
      if (!active || !data) return {state:'missing'}
      if (!code) {
        const city = addressRegion(address)?.municipality
        if (!city) return {state:'failed'}
        const locality = address.trim().replace(/^(?:北海道|東京都|京都府|大阪府|.{2,3}?県)/,'')
        if (!data.features.some(f=>locality.startsWith(f.properties.n) || locality.replace(/^.+?郡/,'').startsWith(f.properties.n))) {
          if (data.features.some(f=>f.properties.n.startsWith(city))) return {state:'failed'}
          return {state:'missing'}
        }
      }
      const result = fillRegulation(parcel,data)
      return 'shares' in result ? {...result,retrievedAt:data.retrievedAt} : result
    }
    void measure().catch(():FillResult=>({state:'failed'})).then(result=>{
      if (active) setLoaded({parcel,address,code,retry,result})
    })
    return ()=>{active=false}
  },[parcel,code,pp,address,enabled,retry])
  return {pp,fill:enabled && loaded && loaded.parcel===parcel && loaded.address===address && loaded.code===code && loaded.retry===retry ? loaded.result : undefined}
}
