import { useEffect,useEffectEvent,useRef,useState } from 'react'
import { area,centroid,featureCollection,union,polygon } from '@turf/turf'
import type { Position } from 'geojson'
import { text,type Site,type Lang } from '../types'
import { searchAddress } from '../data'
import { lotKey,parseLotQuery,type RegistryLot } from '../engine/lotSearch'
import { searchTiles } from '../engine/lotTiles'

export type LotSeed={addressText:string;lotText:string;center?:Position;municipalityCode?:string;start?:boolean}
export default function LotLookup({seed,clicked,lang,onClose,onMap,onApply,selected,setSelected,onFocus}:{
  clicked?:{p:Record<string,string>;center:Position};seed:LotSeed;lang:Lang;onClose:()=>void;onMap:(f:RegistryLot[])=>void;onFocus:(p:Position)=>void
  selected:string[];setSelected:(keys:string[])=>void;onApply:(shape:Site['polygon'],details:Partial<Site>)=>void
}) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const [address,setAddress]=useState(seed.addressText),[numbers,setNumbers]=useState(seed.lotText)
  const [choices,setChoices]=useState<Awaited<ReturnType<typeof searchAddress>>>([])
  const [result,setResult]=useState<Extract<Awaited<ReturnType<typeof searchTiles>>,{ok:true}>>()
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[error,setError]=useState('')
  const controller=useRef<AbortController>(null)
  useEffect(()=>()=>controller.current?.abort(),[])
  const query=parseLotQuery(address+' '+numbers)
  const reset=()=>{controller.current?.abort();setBusy(false);setResult(undefined);onMap([]);setSelected([]);setChoices([]);setError('')}
  async function search(center?:Position,municipalityCode?:string) {
    reset()
    const abort=new AbortController()
    controller.current=abort
    setBusy(true);setProgress('')
    try {
      if(!center) {
        const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(8000)])
        let hits=await searchAddress(address,signal)
        const oaza=address.replace(/([^大])(?:小字|字).+$/, '$1')
        if(!hits.length && oaza!==address)hits=await searchAddress(oaza,signal)
        if(abort.signal.aborted)return
        if(hits.length!==1){setChoices(hits);if(!hits.length)setError(t('所在地が見つかりません。','Locality not found.'));return}
        center=hits[0].geometry.coordinates;municipalityCode=hits[0].properties.addressCode
      }
      onFocus(center)
      const data=await searchTiles(center,1800,{...query,municipalityCode},abort.signal,(n,total)=>{if(!abort.signal.aborted)setProgress(n+'/'+total)})
      if(abort.signal.aborted)return
      if(!data.ok){setError(data.error==='timeout'?t('読み込みが時間切れになりました。','Tile request timed out.'):t('地図データを取得できません。','Could not load registry maps.'));return}
      setResult(data);onMap([...data.matches,...data.suggestions]);setSelected(data.matches.map(f=>lotKey(f.properties)))
      if(data.matches.length)onFocus(centroid(featureCollection(data.matches)).geometry.coordinates)
    } catch {if(!abort.signal.aborted)setError(t('所在地または地図データを取得できません。','Could not retrieve the locality or map data.'))}
    finally {if(!abort.signal.aborted)setBusy(false)}
  }
  const startLookup=useEffectEvent(()=>{void search(seed.center,seed.municipalityCode)})
  useEffect(()=>{if(seed.start)startLookup()},[seed])
  // Resolve a clicked vector feature against the archive before using its geometry.
  // MapLibre's rendered feature can be clipped at the viewport tile boundary.
  const addClick=useEffectEvent(async(hit:NonNullable<typeof clicked>)=>{
    controller.current?.abort()
    const abort=new AbortController()
    controller.current=abort
    setBusy(true);setError('');setProgress('')
    const p=hit.p
    const input=[p.市区町村名,p.大字名,p.丁目名,p.小字名,p.地番].filter(Boolean).join('')
    const data=await searchTiles(hit.center,1000,parseLotQuery(input),abort.signal,(n,total)=>{if(!abort.signal.aborted)setProgress(n+'/'+total)})
    if(abort.signal.aborted)return
    setBusy(false)
    const lot=data.ok && [...data.matches,...data.suggestions].find(f=>lotKey(f.properties)===lotKey(p))
    if(!lot){setError(t('筆の全体を読み込めません。','Could not load the complete parcel.'));return}
    const matches=[...(result?.matches??[]),lot]
    const suggestions=result?.suggestions??[]
    setResult({ok:true,matches,suggestions,missing:result?.missing??[]})
    onMap([...matches,...suggestions]);setSelected([...selected,lotKey(p)])
  })
  useEffect(()=>{if(clicked)void addClick(clicked)},[clicked])
  function apply() {
    const parts=[...result!.matches,...result!.suggestions].filter(f=>selected.includes(lotKey(f.properties)))
    try {
      const merged=parts.length===1?parts[0]:union(featureCollection(parts))
      if(merged?.geometry.type!=='Polygon'){setError(t('評価する筆は辺でつながるように選んでください。','Select parcels that share an edge for evaluation.'));return}
      const shape=polygon(merged.geometry.coordinates)
      if(area(shape)>1e6){setError(t('評価できる面積は100 haまでです。','Evaluation supports up to 100 ha.'));return}
      const info=parts.map(({properties:p})=>p.地番+' '+(p.精度区分||'—')+' / 1:'+(p.縮尺分母||'—')).join(', ')
      const name=parts[0].properties.大字名 || address
      onApply(shape,{name:text(name,name),addressText:address,lotText:numbers,registryParts:parts,registryRetrievedAt:new Date().toISOString(),boundaryBasis:text('登記所備付地図データ（法務省・amx-project）。地番・精度区分／縮尺 '+info+'。測量した境界ではありません。筆界は現地と一致しないことがあります。','Registry map (MOJ / amx-project). Lot, accuracy / scale '+info+'. Map boundaries may differ on the ground. This is not a survey.')})
    } catch {setError(t('選択した筆を結合できません。','Could not join the selected lots.'))}
  }
  return <section className="registry-panel"><button type="button" className="text-button" onClick={onClose}>{t('閉じる','Close')}</button>
    <form onSubmit={e=>{e.preventDefault();void search(address===seed.addressText?seed.center:undefined,address===seed.addressText?seed.municipalityCode:undefined)}}>
    <label>{t('所在地（市区町村・大字）','Municipality and locality')}<input required value={address} onChange={e=>{reset();setAddress(e.target.value)}}/></label>
    <label>{t('地番（複数可・カンマ区切り）','Lot numbers (comma-separated)')}<input required value={numbers} onChange={e=>{reset();setNumbers(e.target.value)}}/></label>
    {query.lots.length>0 && <p>{address} {query.lots[0]} {query.lots.length>1?t('ほか'+(query.lots.length-1)+'筆','and '+(query.lots.length-1)+' more'):''} {t('を登記所備付地図データで探します',' · Search registry maps')}</p>}
    {query.unknown>0 && <p>{t('ほか'+query.unknown+'筆は地番が不明です。','Lot numbers unknown for '+query.unknown+' other parcels.')}</p>}
    <button className="button primary" disabled={busy || !query.lots.length || parseLotQuery(numbers).addressText!==''}>{t('地番で区画を探す','Find parcels by lot number')}</button></form>
    {choices.map((a,i)=><button key={i} onClick={()=>void search(a.geometry.coordinates,a.properties.addressCode)}>{a.properties.title}</button>)}
    {busy && <p role="status">{t('周辺の地図データを読み込み中…','Reading nearby map data…')} {progress} <button onClick={reset}>{t('キャンセル','Cancel')}</button></p>}
    {result?.missing.length ? <p>{result.missing.join(', ')} · {t('検索地点から約1.8 kmの範囲','Within about 1.8 km of the search point')} · {t('この地番は、位置を重ねられる地図データにありません（地図が任意座標の地域、または地番の表記違い）。公図を取得して区画を描くか、ファイルで読み込んでください。','No match in the searched area. Sheets may use local coordinates or lot notation may differ. Obtain a cadastral map and draw or import the boundary.')}</p>:null}
    {result && [result.matches,result.suggestions].map((list,i)=>list.length>0 && <fieldset key={i}><legend>{i?t('候補：近くの同じ地番（所在地を確認）','Suggestions · same number nearby, verify locality'):t('所在地と地番が一致','Matching locality and number')}</legend>{list.map(f=>{
      const p=f.properties,key=lotKey(p)
      return <label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={()=>setSelected(selected.includes(key)?selected.filter(k=>k!==key):[...selected,key])}/>{[p.大字名,p.丁目名,p.小字名,p.地番].filter(Boolean).join(' ')} · {t('図上面積','Mapped area')} {Math.round(area(f)).toLocaleString()} m² · {p.地図名||'—'} / 1:{p.縮尺分母||'—'} · {t('精度区分','Accuracy')} {p.精度区分||'—'}</label>
    })}{i===0 && /字/.test(query.addressText.replace(/^.*?(市|町|村|区)/,'').replace(/^大字/,'')) && list.some(f=>!f.properties.小字名) && <p className="registry-note">{t('この地図データには字名が入っていないため、大字と地番で照合しています。字名は登記事項証明書や公図で確かめてください。','This registry sheet has no 字 name, so the match uses the 大字 and lot number. Check the 字 in the registry certificate or cadastral map.')}</p>}</fieldset>)}
    {result && selected.length>0 && <button className="button primary" onClick={apply}>{t('この区画で評価する','Evaluate selected parcels')}</button>}
    {error && <p role="alert">{error}</p>}</section>
}
