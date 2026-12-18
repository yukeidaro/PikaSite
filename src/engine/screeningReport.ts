import { planningBasis } from "./planningData"
import { fillBasis } from "./fillRegulation"
import { landBasis, landNames } from './landUseData'
import { text, type Evaluation, type Lang, type Site } from '../types'
import { sitePlace } from './addressLots'
import { usesPublicData, type SurveyRow } from './deliverable'
import { longDate, parcelPercent } from '../format'

const labels = [
  text('用途地域','Zoning'), text('都市計画施設','City planning facilities'), text('農地の状況','Farmland'), text('森林区域','Forest zones'),
  text('特定都市河川流域','Specified urban river basins'), text('盛土規制法','Embankment regulation'), text('埋蔵文化財','Buried cultural properties'),
  text('自治体独自の規制','Municipal regulations'), text('建蔽率・容積率／防火・準防火','Building coverage, FAR and fire zones'),
  text('前面道路','Frontage roads'), text('ハザード','Hazards'), text('最寄り変電所','Nearest substation'), text('最寄り鉄塔','Nearest tower'),
  text('通信','Telecommunications'), text('水道・下水道・ガス','Water, sewer and gas'),
]
export const scope = [
  text('本報告書は、対象地について、公表資料、行政機関・事業者への照会等により確認した現況を、各項目の確認日時点で整理したものです。報告範囲は現況の記載に限り、事業適地性、許認可の要否・取得可否および災害リスクの評価は対象外です。','This report records conditions established from published material and inquiries to authorities and operators as of the check date for each item. Its scope excludes site suitability, permit requirements or prospects, and disaster risk assessment.'),
  text('区域への該当状況は、資料上で確認できる範囲で「全域該当」「一部該当」「区域外」「未確認」等を記載します。一部該当の場合は対象地番・範囲を記載します。','Zone coverage is reported as whole parcel, partial, outside or unverified to the extent established by the sources. Partial coverage identifies the affected lots or extent.'),
]
const unknown = text('未確認','Unverified')
export function coverageWord(row: SurveyRow, e: Evaluation, lang: Lang) {
  const t = (ja:string,en:string)=>text(ja,en)[lang]
  if (row.no===6 && row.value?.startsWith(unknown[lang])) return ''
  if (row.status==='answered' || [4,10,12,13,14,15].includes(row.no)) return ''
  function share(value:number,hazard='') {
    if (value === 0) return t('区域外','Outside')
    if (value >= 1-1e-8) return t('全域該当','Whole parcel')+(hazard?t('（'+hazard+'）',' ('+hazard+')'):'')
    const pct = parcelPercent(value,lang,true)
    return t('一部該当（'+(hazard?hazard+'・':'')+'敷地の'+pct+'）','Partial coverage ('+(hazard?hazard+', ':'')+pct+' of parcel)')
  }
  function measurable(outside:number, metres?:number) {
    return metres===undefined || (metres===0 ? outside<1-1e-8 : outside<1e-8 || outside>1-1e-8)
  }
  function measuredShare(outside:number,metres?:number) {
    return share(metres && outside>1-1e-8 ? 0 : 1-outside)
  }
  const partial = t('一部のみ判明','Partially established')
  if (row.no===11) {
    const names = {flood:text('洪水','Flood'),surge:text('高潮','Storm surge'),tsunami:text('津波','Tsunami'),debris:text('土石流','Debris flow'),steep:text('急傾斜','Steep slope'),landslip:text('地すべり','Landslip')}
    const metrics = e.categories.flatMap(c=>c.metrics)
    const hazards = Object.entries(names).map(([id,name])=>({name:name[lang],metric:metrics.find(m=>m.id===id)}))
    const largest = hazards.flatMap(({name,metric})=>{
      const fraction=metric?.affectedFraction
      return metric?.knownFraction && fraction!==undefined && fraction>0 ? [{name,fraction}] : []
    }).sort((a,b)=>b.fraction-a.fraction)[0]
    if (largest) return share(largest.fraction,largest.name)
    if (hazards.every(({metric:m})=>m?.knownFraction===1 && (m.affectedFraction===0 || m.affectedFraction===undefined && m.knownVerdict==='pass'))) return share(0)
    return hazards.some(h=>h.metric?.knownFraction) ? partial : unknown[lang]
  }
  const fireLabel=t('防火・準防火地域：','Fire and quasi-fire zones: ')
  if (row.status==='ask') return (row.no===9?fireLabel:'')+unknown[lang]
  const planning=e.planning
  if (row.no===1) {
    if (row.applies!==undefined) return row.applies?'':share(0)
    if (planning?.state==='ready') {
      const zone=planning.layers.youto
      if (zone.present && (zone.touchingSliver || zone.outside===1 && zone.values?.length===0 || measurable(zone.outside,zone.metres))) return zone.outside<1e-8?'':measuredShare(zone.outside,zone.metres)
    } else {
      const known=e.categories.flatMap(c=>c.metrics).find(m=>m.id==='zoning')?.knownFraction
      if (known) return known>=1-1e-8?'':partial
    }
  }
  if (row.no===6 && e.fill && 'shares' in e.fill && !e.fill.shares['9'] && (e.fill.state==='outside' || measurable(e.fill.outsideShare,e.fill.metres))) return measuredShare(e.fill.outsideShare,e.fill.metres)
  if (row.no===9 && planning?.state==='ready') {
    const fire=planning.layers.bouka
    if (fire.present && (fire.touchingSliver || fire.outside===1 && fire.values?.length===0 || measurable(fire.outside,fire.metres))) return fireLabel+measuredShare(fire.outside,fire.metres)
  }
  if ([3,8].includes(row.no) && e.landUse?.state==='ready') {
    const ids=row.no===3?[6,5] as const:[11,12,13,14,15,16] as const
    const layers=e.landUse.layers
    const selected=row.no===3 ? ids.filter(id=>id===(layers[6]?.share && !layers[6].sliver ? 6 : 5)) : [...ids]
    const mapped=selected.flatMap(id=>{
      const layer=layers[id]
      return layer?.share && !layer.sliver ? [{id,fraction:layer.share}] : []
    }).sort((a,b)=>b.fraction-a.fraction)[0]
    if (mapped) return share(mapped.fraction)+' · '+landNames[mapped.id][lang]
    if (ids.some(id=>layers[id]?.sliver)) return t('境界付近・要確認','Boundary requires verification')
    return t('区域外（概略図）','Outside (approximate map)')
  }
  return (row.no===9?fireLabel:'')+unknown[lang]
}

const itemNumber = (n:number) => String(n).padStart(2,'0')
function citations(row:SurveyRow) {
  if (row.status==='answered') return [
    {title:row.replyOffice || row.source,url:'',date:row.date || ''},
    ...(row.waterReply ? [{title:row.waterReply.who || row.source,url:'',date:row.waterReply.date}] : []),
  ]
  if (row.sourceRefs?.length) return row.sourceRefs
  return usesPublicData(row) ? [{title:row.source,url:'',date:row.date || ''}] : []
}
export function screeningReferences(rows:SurveyRow[],lang:Lang='ja') {
  const refs = new Map<string,{line:string; items:Set<number>}>()
  for (const row of rows) for (const ref of citations(row)) {
    const date = longDate(ref.date,lang)
    const key = JSON.stringify([ref.title,ref.url,date])
    const entry = refs.get(key) ?? {line:[ref.title,ref.url,date].filter(Boolean).join(' · '),items:new Set<number>()}
    entry.items.add(row.no)
    refs.set(key,entry)
  }
  return Array.from(refs.values(),({line,items},i)=>[String(i+1),line,Array.from(items,itemNumber).join(', ')])
}

export type ReportFields = {recipient:string; project:string; number:string}
export type Block = {kind:'title'|'heading'|'paragraph'; value:string} | {kind:'table'; rows:string[][]; widths:number[]; header:boolean}
export function screeningReport(site:Site,e:Evaluation,rows:SurveyRow[],fields:ReportFields,lang:Lang,date:Date):Block[] {
  const t = (ja:string,en:string)=>text(ja,en)[lang]
  const table = (rows:string[][],widths:number[],header=true):Block=>({kind:'table',rows,widths,header})
  const heading = (value:string):Block=>({kind:'heading',value})
  const paragraph = (value:string):Block=>({kind:'paragraph',value})
  const reportDate = longDate(date,lang)
  const recipient=fields.recipient.trim().replace(/\s*御中$/u,'').trim()
  const blocks:Block[] = [{kind:'title',value:t('用地初期スクリーニング調査報告書','Initial site screening report')},table([
    [t('提出先','Recipient'),recipient && recipient+t(' 御中',''),t('報告日','Report date'),reportDate],
    [t('案件名','Project'),fields.project,t('報告書番号','Report number'),fields.number],
    [t('対象地','Site'),t('所在・地番','Address and lot')+' '+(sitePlace(site,lang)||unknown[lang])+(site.lotText?.trim() || /\d/.test(sitePlace(site,lang)||'')?'':t('（地番未特定）',' (lot number unidentified)'))+'\n'+t('対象範囲','Boundary')+' '+(site.boundaryBasis?.[lang] || t('地図上で作図した範囲','Boundary drawn on the map')),t('対象面積','Parcel area'),Number.isFinite(e.areaM2)?t('図上 ','Mapped ')+Math.round(e.areaM2).toLocaleString(lang)+' ㎡':unknown[lang]],
  ],[16,42,18,24],false),heading(t('報告の範囲','Scope')), ...scope.map(s=>paragraph(s[lang]))]
  const sections = [t('都市計画・土地利用','City planning and land use'),t('規制区域・道路・ハザード','Regulatory zones, roads and hazards'),t('電力・通信・供給処理設備','Power, communications and utilities')]
  sections.forEach((name,i)=>{
    const body = rows.slice([0,5,11][i],[5,11,15][i]).map(r=>{
      const lines = [coverageWord(r,e,lang)]
      const answered = r.status==='answered'
      const asset = r.no===13 ? e.nearestTower : null
      if (!answered && asset) {
        const start = (!e.towerFromBoundary) ? t('敷地中心','parcel centre') : t('敷地境界','parcel boundary')
        const end = t('鉄塔','tower')
        const km = asset.km.toFixed(2)
        lines.push(t('直線距離 約'+km+' km（'+start+'から'+end+'まで、OpenStreetMap）','Straight-line distance about '+km+' km ('+start+' to '+end+', OpenStreetMap)'))
      }
      const question = r.status==='ask' && [2,4,5,6,7,8,14,15].includes(r.no) && (r.no===14 || (lang==='ja' ? /(?:か。|(?<!未)確認)$/u.test(r.value) : /^(?:Check|Confirm|Is |Are |Does )/i.test(r.value) || /\?$/.test(r.value)))
      const value = r.status==='ask' && r.no===10 ? r.basis
        : /再試行|retry/i.test(r.value) && !answered ? t('未確認（公開データを取得できませんでした）','Unverified (public data could not be retrieved)')
        : question ? t('確認事項：','To confirm: ')+r.value : r.value===unknown[lang] && !answered ? t('未確認（判断できる資料・照会回答なし）','Unverified (no supporting data or office reply)') : r.value
      if (!asset || answered) lines.push(value || unknown[lang])
      if (!answered && r.classification) lines.push(r.classification)
      if (!answered && r.no===13 && !asset && e.gsiLineKm!=null && !e.nearestLine) lines.push(t('敷地境界から送電線までの直線距離（国土地理院）','Straight-line distance from parcel boundary to line (GSI)'))
      if (!answered && r.no===10 && r.status!=='ask') lines.push(r.basis)
      if (answered && r.replyOffice) lines.push(r.replyOffice)
      if (r.waterReply && r.waterReply.who!==r.replyOffice) lines.push(t('水道','Water')+' · '+r.waterReply.who)
      if (r.status==='ask') lines.push(t('確認先：','Office: ')+r.askWho)
      // Do not say 未確認 twice when the value itself starts with it.
      if (lines[0]===unknown[lang] && lines.slice(1).find(Boolean)?.startsWith(unknown[lang])) lines.shift()
      const source = [...new Set(citations(r).map(ref=>ref.title))].join(' / ') || r.source
      const checked=longDate(r.date,lang) || citations(r).map(ref=>ref.date).filter(Boolean).sort().reverse().map(d=>longDate(d,lang)).find(Boolean)
      return [itemNumber(r.no)+' '+labels[r.no-1][lang],[...new Set(lines.filter(Boolean))].join('\n'),[t('資料・照会先','Source / office')+' '+source,checked ? t('確認日','Checked')+' '+checked : usesPublicData(r) && t('（データ取得日不明）','(Retrieval date unknown)'),usesPublicData(r)&&t('（公開データ・窓口未確認）','(Public data, unverified by office)')].filter(Boolean).join('\n')]
    })
    blocks.push(heading(name),table([[t('調査項目','Item'),t('確認した現況','Recorded conditions'),t('根拠・確認日','Evidence and date')],...body],[21,49,30]))
    if (i===1) blocks.push(paragraph(t('※ 前面道路が複数ある場合は路線ごとに、ハザードの掲載資料が複数ある場合は資料ごとに記載します。','List each frontage road and each published hazard source separately.')))
    if (i===2) blocks.push(paragraph(t('※ 距離は起終点と直線距離等の測り方を併記します。通信および供給処理設備は、資料・照会で確認できた整備状況を記載します。','Distances identify endpoints and measurement methods. Communications and utilities reflect infrastructure documented by sources or replies.')))
  })
  blocks.push(heading(t('添付資料・参照資料','Attachments and references')),table([[t('資料番号','No.'),t('資料名・発行元・URL等','Title, publisher, URL and date'),t('該当項目','Items')],...screeningReferences(rows,lang)],[13,69,18]),...[e.planning?.state==='ready' && planningBasis,e.landUse?.state==='ready' && landBasis,e.fill && 'shares' in e.fill && fillBasis].flatMap(note=>note?[paragraph(t('資料の精度：','Source accuracy: ')+note[lang])]:[]),paragraph(t('作成：PikaSite（公開データによる一次整理）。窓口での確認前の内容を含みます。','Prepared by PikaSite from public data. Includes information pending office confirmation.')))
  return blocks
}
