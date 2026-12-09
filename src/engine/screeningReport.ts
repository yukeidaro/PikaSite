import { landNames } from './landUseData'
import { text, type Evaluation, type Lang, type Site } from '../types'
import { sitePlace } from './addressLots'
import { usesPublicData, type SurveyRow } from './deliverable'
import { jstDate } from '../format'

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
  if ([10,12,13,14,15].includes(row.no)) return ''
  if (row.status === 'ask' || row.status === 'answered') return unknown[lang]
  // Zoning answers "which zone", not "inside or outside": when the whole parcel lies in
  // designated zones, the zone names and shares in the value say it; no coverage word.
  if (row.no === 1 && row.applies === undefined && e.planning?.state === 'ready' && e.planning.layers.youto.present && e.planning.layers.youto.outside < 1e-8) return ''
  function share(value:number) {
    if (value === 0) return text('区域外','Outside')[lang]
    if (value === 1) return text('全域該当','Whole parcel')[lang]
    if (!(value > 0 && value < 1)) return unknown[lang]
    const pct = Math.round(value*100)
    if (!pct || pct === 100) return text('一部該当','Partial coverage')[lang]
    return text('一部該当（敷地の約'+pct+'%）','Partial coverage (about '+pct+'% of parcel)')[lang]
  }
  // A mapped crossing (zero distance and positive areas on both sides) establishes
  // partial coverage. Mere contact or a nearby boundary does not establish extent.
  function measurable(outside:number, metres?:number) {
    return metres===undefined || metres===0 && outside>1e-8 && outside<1-1e-8
  }
  if (row.no === 1 || row.no === 6) {
    if (row.applies !== undefined) return share(Number(row.applies))
    if (row.no === 1 && e.planning?.state === 'ready') {
      const zone = e.planning.layers.youto
      if (zone.present && measurable(zone.outside,zone.metres)) return share(1-zone.outside)
    }
    if (row.no === 6 && e.fill && 'shares' in e.fill && !e.fill.shares['9'] && measurable(e.fill.outsideShare,e.fill.metres)) return share(1-e.fill.outsideShare)
  }
  if (row.no===1 && e.planning?.state!=='ready' && e.categories.flatMap(c=>c.metrics).find(m=>m.id==='zoning')?.knownFraction===1) return share(1)
  if (row.no===9 && e.planning?.state==='ready') {
    const fire = e.planning.layers.bouka
    if (fire.present && measurable(fire.outside,fire.metres)) return share(1-fire.outside)+' · '+text('防火・準防火地域','Fire and quasi-fire zones')[lang]
  }
  // The land-use map describes individual designations, not all municipal rules or legal farmland status.
  if ([3,8].includes(row.no) && e.landUse?.state === 'ready') {
    const ids = row.no === 3 ? [6,5] as const : [11,12,13,14,15,16] as const
    for (const id of ids) {
      const layer = e.landUse.layers[id]
      if (layer?.share && !layer.sliver && layer.metres === undefined) return share(layer.share)+' · '+landNames[id][lang]
    }
  }
  if (row.no === 11) {
    const metrics = e.categories.flatMap(c=>c.metrics)
    const hazards = ['flood','surge','tsunami','debris','steep','landslip'].map(id=>metrics.find(m=>m.id===id))
    if (hazards.some(m=>m?.knownFraction===1 && m.affectedFraction===1)) return share(1)
    if (hazards.every(m=>m?.knownFraction===1)) {
      const fractions = hazards.map(m=>m?.affectedFraction ?? (m?.knownVerdict==='pass' ? 0 : NaN))
      if (fractions.every(n=>n===0)) return share(0)
      const positive = fractions.filter(n=>n>0)
      if (fractions.reduce((a,b)=>a+b,0)<1 && positive.length) return positive.length===1 ? share(positive[0]) : text('一部該当','Partial coverage')[lang]
    }
  }
  return unknown[lang]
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
export function screeningReferences(rows:SurveyRow[]) {
  const refs = new Map<string,{line:string; items:Set<number>}>()
  for (const row of rows) for (const ref of citations(row)) {
    const date = ref.date && jstDate(ref.date)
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
  const reportDate = new Intl.DateTimeFormat(lang==='ja'?'ja-JP':'en-GB',{timeZone:'Asia/Tokyo',dateStyle:'long'}).format(date)
  const blocks:Block[] = [{kind:'title',value:t('用地初期スクリーニング調査報告書','Initial site screening report')},table([
    [t('提出先','Recipient'),lang==='ja' ? [fields.recipient.trim().replace(/\s*御中$/u,''),t('御中','')].filter(Boolean).join(' ') : fields.recipient,t('報告日','Report date'),reportDate],
    [t('案件名','Project'),fields.project,t('報告書番号','Report number'),fields.number],
    [t('対象地','Site'),t('所在・地番','Address and lot')+' '+(sitePlace(site,lang)||unknown[lang])+'\n'+t('対象範囲','Boundary')+' '+(site.boundaryBasis?.[lang] || t('地図上で作図した範囲','Boundary drawn on the map')),t('対象面積','Parcel area'),Number.isFinite(e.areaM2)?t('図上 ','Mapped ')+Math.round(e.areaM2).toLocaleString(lang)+' ㎡':unknown[lang]],
  ],[16,42,18,24],false),heading(t('報告の範囲','Scope')), ...scope.map(s=>paragraph(s[lang]))]
  const sections = [t('都市計画・土地利用','City planning and land use'),t('規制区域・道路・ハザード','Regulatory zones, roads and hazards'),t('電力・通信・供給処理設備','Power, communications and utilities')]
  sections.forEach((name,i)=>{
    const body = rows.slice([0,5,11][i],[5,11,15][i]).map(r=>{
      const lines = [coverageWord(r,e,lang)]
      const answered = r.status==='answered'
      const asset = r.no===12 ? e.nearestSupply : r.no===13 ? e.nearestTower : null
      if (!answered && asset) {
        const start = (r.no===13 && !e.towerFromBoundary || r.no===12 && site.ocean) ? t('敷地中心','parcel centre') : t('敷地境界','parcel boundary')
        const end = r.no===12 ? t('変電所','substation') : t('鉄塔','tower')
        const km = asset.km.toFixed(2)
        lines.push(t('直線距離 約'+km+' km（'+start+'から'+end+'まで、OpenStreetMap）','Straight-line distance about '+km+' km ('+start+' to '+end+', OpenStreetMap)'))
      }
      if (!(asset && r.no===13 && !answered)) lines.push(r.status==='ask' && r.value ? t('確認事項：','To confirm: ')+r.value : r.value || unknown[lang])
      if (!answered && r.no===13 && !asset && r.status!=='ask') {
        lines.push(e.nearestLine ? t('敷地中心から送電線までの直線距離（OpenStreetMap）','Straight-line distance from parcel centre to line (OpenStreetMap)') : t('敷地境界から送電線までの直線距離（国土地理院）','Straight-line distance from parcel boundary to line (GSI)'))
      }
      if (!answered && r.no===10 && r.status!=='ask') lines.push(r.basis)
      if (answered && r.replyOffice) lines.push(r.replyOffice)
      if (r.waterReply && r.waterReply.who!==r.replyOffice) lines.push(t('水道','Water')+' · '+r.waterReply.who)
      if (r.status==='ask') lines.push(t('窓口に確認が必要（確認先：'+r.askWho+'）','Office confirmation needed ('+r.askWho+')'))
      const source = [...new Set(citations(r).map(ref=>ref.title))].join(' / ') || r.source
      return [itemNumber(r.no)+' '+labels[r.no-1][lang],[...new Set(lines.filter(Boolean))].join('\n'),[t('資料・照会先','Source / office')+' '+source,t('確認日','Checked')+' '+jstDate(r.date),usesPublicData(r)&&t('（公開データ・窓口未確認）','(Public data, unverified by office)')].filter(Boolean).join('\n')]
    })
    blocks.push(heading(name),table([[t('調査項目','Item'),t('確認した現況','Recorded conditions'),t('根拠・確認日','Evidence and date')],...body],[21,49,30]))
    if (i===1) blocks.push(paragraph(t('※ 前面道路が複数ある場合は路線ごとに、ハザードの掲載資料が複数ある場合は資料ごとに記載します。','List each frontage road and each published hazard source separately.')))
    if (i===2) blocks.push(paragraph(t('※ 距離は起終点と直線距離等の測り方を併記します。通信および供給処理設備は、資料・照会で確認できた整備状況を記載します。','Distances identify endpoints and measurement methods. Communications and utilities reflect infrastructure documented by sources or replies.')))
  })
  blocks.push(heading(t('添付資料・参照資料','Attachments and references')),table([[t('資料番号','No.'),t('資料名・発行元・URL等','Title, publisher, URL and date'),t('該当項目','Items')],...screeningReferences(rows)],[13,69,18]),paragraph(t('作成：PikaSite（公開データによる一次整理）。窓口での確認前の内容を含みます。','Prepared by PikaSite from public data. Includes information pending office confirmation.')))
  return blocks
}
