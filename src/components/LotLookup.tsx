import { useEffect,useEffectEvent,useRef,useState } from 'react'
import { area,centroid,featureCollection } from '@turf/turf'
import type { Position } from 'geojson'
import { text,type Site,type Lang } from '../types'
import { externalServicesEnabled, registryCenter, searchAddress, REGISTRY_SOURCE_PROPERTY } from '../data'
import { lotKey,normalizeLot,omittedAza,uncheckedAza,parseLotQuery,type RegistryLot } from '../engine/lotSearch'
import { layoutLots,MAX_GAP_METRES,type LotLayout } from '../engine/lotGroups'
import { geocoderLocality } from '../engine/addressLots'
import { searchTiles } from '../engine/lotTiles'

export type LotSeed={addressText:string;lotText:string;center?:Position;municipalityCode?:string;start?:boolean}
export function MissingLotMessages({missing,suggestions,lang,incomplete}:{missing:string[];suggestions:RegistryLot[];lang:Lang;incomplete?:boolean}) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  if(incomplete && missing.length) return <p>{missing.join(', ')} · {t('未確認です。取得できた範囲に一致する筆がありません。','Unverified. No match in the available data.')}</p>
  return missing.map(n=><p key={n}>{n} · {suggestions.some(f=>normalizeLot(f.properties.地番)===n)
      ? t('所在地が一致しませんでした。下の候補に同じ地番があります。所在地を確認して選んでください。','A nearby candidate has the same lot number. Verify its locality before selecting it.')
      : t('検索した範囲にこの地番は見つかりませんでした（地図が任意座標の地域、または地番の表記違い）。公図を取得して区画を描くか、ファイルで読み込んでください。','No match in the searched area. Obtain a cadastral map and draw or import the boundary.')}</p>)
}

export default function LotLookup({seed,clicked,lang,onClose,onMap,onApply,selected,setSelected,onFocus}:{
  clicked?:{p:Record<string,string>;center:Position};seed:LotSeed;lang:Lang;onClose:()=>void;onMap:(f:RegistryLot[])=>void;onFocus:(p:Position)=>void
  selected:string[];setSelected:(keys:string[])=>void;onApply:(shape:Site['polygon'],details:Partial<Site>)=>void
}) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const [address,setAddress]=useState(seed.addressText),[numbers,setNumbers]=useState(seed.lotText)
  const [choices,setChoices]=useState<Awaited<ReturnType<typeof searchAddress>>>([])
  const [result,setResult]=useState<Extract<Awaited<ReturnType<typeof searchTiles>>,{ok:true}>>()
  const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[error,setError]=useState('')
  const [failedTiles,setFailedTiles]=useState(0)
  const controller=useRef<AbortController>(null)
  useEffect(()=>()=>controller.current?.abort(),[])
  const query=parseLotQuery(address+' '+numbers)
  const reset=()=>{controller.current?.abort();setBusy(false);setResult(undefined);onMap([]);setSelected([]);setChoices([]);setFailedTiles(0);setError('')}
  async function search(center?:Position,municipalityCode?:string) {
    reset()
    const abort=new AbortController()
    controller.current=abort
    setBusy(true);setProgress('')
    try {
      if(!center) {
        const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(8000)])
        const local=await registryCenter(address,signal).catch(()=>undefined)
        if (local) {center=local.center;municipalityCode=local.municipalityCode}
        else if (!externalServicesEnabled()) {setError(t('この所在地は外部データをオンにして検索してください。','Enable external data to search this address.'));return}
      }
      if(!center) {
        const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(8000)])
        let hits=await searchAddress(address,signal)
        const oaza=geocoderLocality(address)
        if(!hits.length && oaza!==address)hits=await searchAddress(oaza,signal)
        if(abort.signal.aborted)return
        if(hits.length!==1){setChoices(hits);if(!hits.length)setError(t('所在地が見つかりません。','Locality not found.'));return}
        center=hits[0].geometry.coordinates;municipalityCode=hits[0].properties.addressCode
      }
      onFocus(center)
      const data=await searchTiles(center,1800,{...query,municipalityCode},abort.signal,(n,total)=>{if(!abort.signal.aborted)setProgress(n+'/'+total)})
      if(abort.signal.aborted)return
      if(!data.ok){setFailedTiles(data.badTiles??0);setError(data.error==='timeout'?t('読み込みが時間切れになりました。','Tile request timed out.'):t('地図データを取得できません。','Could not load registry maps.'));return}
      const order=(f:RegistryLot)=>query.lots.indexOf(normalizeLot(f.properties.地番))
      data.matches.sort((a,b)=>order(a)-order(b))
      // Keep other localities available for unresolved searches. Once all 字 and
      // numbers match, distant namesakes should not determine the map extent.
      if (!data.incomplete && !data.missing.length && data.matches.every(f=>f.properties.小字名 && !omittedAza(f.properties,query.addressText))) data.suggestions=[]
      setResult(data);onMap([...data.matches,...data.suggestions])
      setSelected(data.matches.filter(f=>!data.ambiguous.includes(normalizeLot(f.properties.地番)) &&
        !(data.incomplete && omittedAza(f.properties,query.addressText))).map(f=>lotKey(f.properties)))
      if(data.matches.length)onFocus(centroid(featureCollection(data.matches)).geometry.coordinates)
      // A lot number typed with its address (home chat or map search) evaluates at once when exactly one lot matches
      // both; same numbers in other localities stay listed as suggestions.
      if(firstSearch.current && data.matches.length===1 && !data.ambiguous.length && !data.missing.length && !data.incomplete){
        firstSearch.current=false
        const layout=layoutLots(data.matches)
        if(layout.kind==='single')applyShape(layout.shape,data.matches)
      }
      firstSearch.current=false
    } catch {if(!abort.signal.aborted)setError(t('所在地または地図データを取得できません。','Could not retrieve the locality or map data.'))}
    finally {if(!abort.signal.aborted)setBusy(false)}
  }
  const firstSearch=useRef(false)
  const startLookup=useEffectEvent(()=>{firstSearch.current=true;void search(seed.center,seed.municipalityCode)})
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
    const key=lotKey(p)
    const matches=[...(result?.matches??[]).filter(f=>lotKey(f.properties)!==key),lot]
    const suggestions=(result?.suggestions??[]).filter(f=>lotKey(f.properties)!==key)
    setResult({ok:true,incomplete:result?.incomplete || data.incomplete,badTiles:(result?.badTiles??0)+data.badTiles,ambiguous:result?.ambiguous??[],matches,suggestions,missing:result?.missing??[]})
    onMap([...matches,...suggestions]);setSelected([...new Set([...selected,key])])
  })
  useEffect(()=>{if(clicked)void addClick(clicked)},[clicked])
  const [splitState,setSplit]=useState<{key:string;layout:Extract<LotLayout,{kind:'separate'}>}>()
  const split=splitState?.key===selected.join('|') && result ? splitState.layout : undefined
  const m2=(n:number)=>Math.round(n).toLocaleString()+' m²'
  function applyShape(shape:Site['polygon'],parts:RegistryLot[],extra?:{ja:string;en:string}) {
    if(area(shape)>1e6){setError(t('評価できる面積は100 haまでです。','Evaluation supports up to 100 ha.'));return}
    const info=parts.map(({properties:p})=>p.地番+' '+(p.精度区分||'—')+(p.縮尺分母?' / 1:'+p.縮尺分母:'')).join(', ')
    const name=parts[0].properties.大字名 || address
    const lots=parts.map(f=>f.properties.地番).join(',')
    const codes=new Set(parts.map(f=>f.properties.市区町村コード))
    const municipalityCode=codes.size===1?parts[0].properties.市区町村コード:undefined
    // Lots from the bundled registry cells name their own source (data.ts); the rest come from the amx-project tiles.
    const bundled=parts.every(f=>f.properties[REGISTRY_SOURCE_PROPERTY])
    const [ja,en]=bundled?[parts[0].properties[REGISTRY_SOURCE_PROPERTY].split('|')[0],'Registry map (MOJ, AIGID GeoJSON conversion)']:['登記所備付地図データ（法務省・amx-project）','Registry map (MOJ / amx-project)']
    onApply(shape,{name:text(name,name),municipalityCode,addressText:address,lotText:lots,registryParts:parts,registryRetrievedAt:new Date().toISOString(),boundaryBasis:text(ja+'。地番・精度区分／縮尺 '+info+'。'+(extra?.ja??'')+'測量した境界ではありません。筆界は現地と一致しないことがあります。',en+'. Lot, accuracy / scale '+info+'. '+(extra?.en??'')+'Map boundaries may differ on the ground. This is not a survey.')})
  }
  function apply() {
    const parts=[...result!.matches,...result!.suggestions].filter(f=>selected.includes(lotKey(f.properties)))
    try {
      const layout=layoutLots(parts)
      if(layout.kind==='single'){applyShape(layout.shape,parts);return}
      setSplit({key:selected.join('|'),layout})
    } catch {setError(t('選択した筆を結合できません。','Could not join the selected lots.'))}
  }
  const lotList=(lots:RegistryLot[])=>lots.map(f=>f.properties.地番).join('、')
  const badTiles=result?.badTiles ?? failedTiles
  return <section className="registry-panel"><button type="button" className="text-button" onClick={onClose}>{t('閉じる','Close')}</button>
    <form onSubmit={e=>{e.preventDefault();void search(address===seed.addressText?seed.center:undefined,address===seed.addressText?seed.municipalityCode:undefined)}}>
    <label>{t('所在地（市区町村・大字）','Municipality and locality')}<input required value={address} onChange={e=>{reset();setAddress(e.target.value)}}/></label>
    <label>{t('地番（複数可・カンマ区切り）','Lot numbers (comma-separated)')}<input required value={numbers} onChange={e=>{reset();setNumbers(e.target.value)}}/></label>
    {query.lots.length>0 && <p>{address} {query.lots[0]} {query.lots.length>1?t('ほか'+(query.lots.length-1)+'筆','and '+(query.lots.length-1)+' more'):''} {t('を登記所備付地図データで探します',' · Search registry maps')}</p>}
    {query.unknown>0 && <p>{t('ほか'+query.unknown+'筆は地番が不明です。','Lot numbers unknown for '+query.unknown+' other parcels.')}</p>}
    <button className="button primary" disabled={busy || !query.lots.length || parseLotQuery(numbers).addressText!==''}>{t('地番で区画を探す','Find parcels by lot number')}</button></form>
    {choices.map((a,i)=><button key={i} onClick={()=>void search(a.geometry.coordinates,a.properties.addressCode)}>{a.properties.title}</button>)}
    {busy && <p role="status">{t('周辺の地図データを読み込み中…','Reading nearby map data…')} {progress} <button onClick={reset}>{t('キャンセル','Cancel')}</button></p>}
    {!!badTiles && <p>{t('読み込めない地図タイルが'+badTiles+'枚ありました',badTiles+' map tiles could not be read.')}</p>}
    {result?.incomplete && <p role="status">{externalServicesEnabled()?t('一部の範囲は未確認です。再検索するか、字名と地番を確認して選んでください。','Coverage incomplete. Retry or verify the locality and lot number before selecting.'):t('同梱の地図のみ検索しました。未確認の地番は外部データをオンにして再検索してください。','Only bundled maps were searched. Enable external data to check the remaining numbers.')}</p>}
    {!!result?.ambiguous.length && <p>{t('同じ地番が複数の字にあります。字名を確かめて選んでください。','Multiple aza share this lot number. Check the aza and select the parcel.')}</p>}
    {result && <MissingLotMessages {...result} lang={lang}/>}
    {result && [result.matches,result.suggestions].map((list,i)=>list.length>0 && <fieldset key={i}><legend>{i?t('候補：近くの同じ地番（所在地を確認）','Suggestions · same number nearby, verify locality'):t('所在地と地番が一致','Matching locality and number')}</legend>{list.map(f=>{
      const p=f.properties,key=lotKey(p)
      return <label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={()=>setSelected(selected.includes(key)?selected.filter(k=>k!==key):[...selected,key])}/>{[p.大字名,p.丁目名,p.小字名,p.地番].filter(Boolean).join(' ')} · {t('図上面積','Mapped area')} {Math.round(area(f)).toLocaleString()} m² {p.地図名} {p.縮尺分母 && '1:'+p.縮尺分母} · {t('精度区分','Accuracy')} {p.精度区分||'—'}</label>
    })}{i===0 && list.some(f=>uncheckedAza(f.properties,query.addressText)) && <p className="registry-note">{t('この地図データには字名が入っていないため、大字と地番で照合しています。字名は登記事項証明書や公図で確かめてください。','This registry sheet has no 字 name, so the match uses the 大字 and lot number. Check the 字 in the registry certificate or cadastral map.')}</p>}</fieldset>)}
    {result && selected.length>0 && !split && <button className="button primary" onClick={apply}>{t('この区画で評価する','Evaluate selected parcels')}</button>}
    {split && <div ref={el=>{el?.scrollIntoView({block:'nearest'})}} className="registry-split" role="group" aria-label={t('離れた筆の扱い','Separated parcels')}>
      <p>{t('選んだ筆は'+split.groups.length+'か所に分かれています。','The selected parcels form '+split.groups.length+' separate areas.')}</p>
      {split.joined ? <><button className="button primary" onClick={()=>{const j=split.joined!;applyShape(j.shape,split.groups.flatMap(g=>g.lots),text('離れた筆の間（道路・水路など）約'+m2(j.extraM2)+'を含めた範囲です（筆の合計 約'+m2(j.lotAreaM2)+'）。','Includes about '+m2(j.extraM2)+' between separated lots, such as roads or channels (lots total about '+m2(j.lotAreaM2)+'). '))}}>{t('間の道路・水路なども含めて1つの区画として評価する','Evaluate as one site, including the land between')}</button>
        <small>{t('筆の合計 約'+m2(split.joined.lotAreaM2)+' ／ 評価する範囲 約'+m2(split.joined.areaM2)+'（間の土地 約'+m2(split.joined.extraM2)+'を含みます）','Lots total about '+m2(split.joined.lotAreaM2)+' / evaluated area about '+m2(split.joined.areaM2)+' (includes about '+m2(split.joined.extraM2)+' between them)')}</small></>
        : <p>{t('筆の間が'+MAX_GAP_METRES+' m以上離れているため、1つの区画にはまとめられません。かたまりごとに評価してください。','The parcels are more than '+MAX_GAP_METRES+' m apart, so they cannot form one site. Evaluate each area separately.')}</p>}
      {split.groups.map((g,i)=><button key={i} className="button secondary" onClick={()=>applyShape(g.shape,g.lots)}>{t(lotList(g.lots)+' だけを評価する（約'+m2(g.areaM2)+'）','Evaluate only '+lotList(g.lots)+' (about '+m2(g.areaM2)+')')}</button>)}
      <button type="button" className="text-button" onClick={()=>setSplit(undefined)}>{t('選び直す','Change selection')}</button>
    </div>}
    {error && <p role="alert">{error}</p>}</section>
}
