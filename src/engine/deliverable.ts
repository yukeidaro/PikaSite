import { mapCheckNote } from './mapCheck'
import { landBasis, landSources, landValue } from './landUseData'
import { eadas, forestCredit, forestSource, forestValue, type ForestResult } from './forest'
import { planningBasis,planningValue,planningSource } from './planningData'
import { fillBasis,fillSource,fillValue } from './fillRegulation'
import { jstDate } from '../format'
import { gsiLineLabel, gsiFailure, gsiEmpty, gsiBasis } from '../engine/powerLabels'
import { powerAnswerSummary, separationTitle } from './powerAnswer'
import { separationValue } from './residenceSeparation'
import { text, type Evaluation, type Nearest, type InquiryRecord, type InquiryRecords, type Lang, type Metric, type Site } from '../types'
import { HAZARD_CATALOG, ZONING_CATALOG } from '../config'
import { hasRecordedAnswer, answerText } from './inquiryAnswers'
import { surveyOffices } from './phoneInquiry'
import type { Inquiry } from './inquiries'
import { earthworkLevelText } from './earthwork'
import { UI } from '../i18n'
import { faultCatalog } from '../officialLayers'

export const surveyTitle = text('調査成果表（15項目）', 'Survey deliverable (15 items)')
export const statuses = {
  estimate:text('公開データ（目安）','Public data checked (estimate)'),
  confirmed: text('公開データで確認済み', 'Public data confirmed'),
  partial: text('一部のみ判明', 'Partially established'),
  ask: text('窓口に要確認', 'Ask the office'),
  answered: text('窓口回答あり', 'Reply recorded'),
}
export const surveyLabels = [
  text('用途地域', 'Zoning'), text('都市計画施設の有無', 'City planning facilities'),
  text('農地の指定状況（農地法）', 'Farmland designation (Agricultural Land Act)'),
  text('森林区域の指定の有無（森林法）', 'Forest designation (Forest Act)'),
  text('特定都市河川浸水被害対策法に基づく流域の指定状況', 'Specified urban river basin designation'),
  text('盛土規制法（宅地造成等工事規制区域または特定盛土等規制区域）', 'Residential land development or specific embankment regulation zone'),
  text('埋蔵文化財の指定の有無', 'Buried cultural property designation'),
  text('その他景観・自然保護関係に関する自治体独自の規制', 'Local landscape and conservation rules'),
  text('建蔽率・容積率・防火または準防火地域', 'Building coverage, floor area ratio and fire zones'),
  text('前面道路の幅員・種類', 'Frontage road width and type'), text('ハザードの状況', 'Hazards'),
  text('最寄り変電所の名称・本件地からの距離', 'Nearest substation name and distance'),
  text('最寄り鉄塔から本件地までの距離', 'Distance to nearest transmission tower'),
  text('通信の状況', 'Telecommunications'), text('水道・下水道・ガスの設備の敷設状況', 'Water, sewer and gas mains'),
]
const rowOffices = ['planning','planning','farmland','forest','river','fill','heritage','ordinance','planning','building','hazards','utility','utility','fiber','services']
export function officeRows(id: string) {
  return id === 'water' ? [15] : rowOffices.flatMap((office,i) => office === id ? [i+1] : [])
}
export function selectedRows(id: string, record?: InquiryRecords[string]) {
  return (record?.appliesTo ?? []).filter(n => officeRows(id).includes(n))
}
type Status = keyof typeof statuses
type SourceRef = {title:string; url:string; date:string}
export type SurveyRow = { no: number; classification?: string; applies?: boolean; label: string; value: string; status: Status; basis: string; source: string; askWho: string; inquiryId?: string; links: string[]; date?: string; replyOffice?: string; note?: string; sourceRefs?: SourceRef[]; waterReply?: {value:string; who:string; date:string; byMail?: boolean}; /** The recorded reply arrived as an email. */ replyByMail?: boolean }
/** A reply email was found for the inquiry, so the answer came by email rather than at the office or by phone. */
const byMail = (record?: InquiryRecord) => !!record && (!!record.mailReply || !!record.history?.some(event => event.kind === 'received'))
export function deliverableRows(_site: Site, e: Evaluation, records: InquiryRecords, extras: { frontage?: import('./frontage').Frontage; items?: Inquiry[]; forest?:ForestResult; powerAnswerMaxMonths?: number }, lang: Lang): SurveyRow[] {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const metrics = e.categories.flatMap(c => c.metrics)
  const metric = (id: string) => metrics.find(m => m.id === id)
  const planning = t('市町村の都市計画担当', 'Municipal planning office')
  const power = t('電力会社', 'Electric utility')
  const osm = '© OpenStreetMap contributors'
  const unknown = t('未確認', 'Unverified')
  const km = (n: number) => n.toFixed(2) + ' km'
  const rows: SurveyRow[] = []
  function row(id: string | undefined, who: string, value: string, status: Status = 'ask', m?: Metric, basis = '', source = '', links: string[] = []) {
    const item = extras.items?.find(i => i.id === id)
    rows.push({ no: rows.length + 1, label: surveyLabels[rows.length][lang], value, status, inquiryId: id, askWho: item?.office[lang] ?? who,
      date: m?.retrievedAt, sourceRefs: m?.knownFraction && m.sourceUrl ? [{title:m.source[lang],url:m.sourceUrl,date:m.retrievedAt}] : [], basis: basis || m?.detail[lang] || item?.questions.map(q => q[lang]).join(' ') || value,
      source: source || m?.source?.[lang] || t('窓口で確認', 'Office inquiry'), links: [...(m?.sourceUrl && [HAZARD_CATALOG, ZONING_CATALOG, 'https://www.openstreetmap.org/copyright'].includes(m.sourceUrl) ? [m.sourceUrl] : []), ...links] })
  }
  const z = metric('zoning')
  // The report's zoning metric is the one computation of zone shares; the sheet repeats it rather than recomputing.
  const regionalZone = e.zoningNames && z ? z.value[lang] : e.zoningNames?.[lang]
  const limits = metric('coverageFar')
  const {coverage, far} = e.zoningLimits ?? {}
  const mappedLimits = coverage != null || far != null
  const vintage = limits?.source.ja.match(/(\d{4})年度/)?.[1]
  const limitValue = mappedLimits
    ? (vintage ? t('用途地域（'+vintage+'年度データ）では', 'Use zones (FY '+vintage+'): ') : '') + [t('建蔽率', 'Coverage') + ' ' + (coverage == null ? unknown : coverage + '%'), t('容積率','FAR') + ' ' + (far == null ? unknown : far + '%')].join(' / ')
    : t('公開データでは不明','Unknown in public data')
  const national=e.planning
  // The evaluation picks one zoning source (bundled A29 first, the 2024 city planning decisions where A29 has
  // no coverage). The sheet follows that choice so its shares match the report's zoning metric exactly.
  const regionalUsed=national?.state==='ready' && !!z?.knownFraction && z.sourceUrl!==planningSource
  const planningRow=(field:'zone'|'limits')=>{
    if (!national) return
    const classification=field==='zone' && national.state==='ready' ? planningValue(national,'classification',lang,true) : ''
    let value=planningValue(national,field,lang,field==='zone')
    if (regionalUsed) {
      value=field==='zone'
        ? [regionalZone,t('現行の指定は窓口で確認','Confirm current designation with the office')].filter(Boolean).join(' / ')
        : [limitValue,planningValue(national,'fire',lang)].filter(Boolean).join(' / ')
      const regionalMetric=field==='zone'?z:limits
      row('planning',planning,value,regionalMetric?.knownFraction || field==='limits' && mappedLimits ? 'partial' : 'ask',regionalMetric,'',regionalMetric?.source[lang] ?? planningBasis[lang],[planningSource])
      const added=rows[rows.length-1]
      if (classification) added.classification=classification
      added.sourceRefs=[...(regionalMetric?.sourceUrl ? [{title:regionalMetric.source[lang],url:regionalMetric.sourceUrl,date:regionalMetric.retrievedAt}] : []),...(field==='limits' ? [{title:planningBasis[lang],url:planningSource,date:national.retrievedAt??''}] : [])]
      return
    }
    if (national.state!=='ready' && national.state!=='loading') {
      const regional=field==='zone' ? regionalZone : limitValue
      if (regional && (field==='zone' || mappedLimits)) value=[regional,national.state==='missing' ? t('都市計画決定情報に当該市町村の収録なし','Municipality absent from city planning decisions') : t('2024年度の都市計画決定情報は未取得','FY2024 city planning decisions unavailable')].join(' · ')
      else if (field==='zone' && national.state==='missing') value=t('未確認（'+value+'）','Unverified ('+value+')')
    }
    if (field==='limits' && national.state!=='ready') value+=' · '+t('防火・準防火地域は未確認','Fire and quasi-fire zones unverified')
    const regionalMetric=national.state!=='ready' ? (field==='zone'?z:limits) : undefined
    row('planning',planning,value,national.state==='ready'?'estimate':regionalMetric?.knownFraction?'partial':'ask',regionalMetric,planningBasis[lang],regionalMetric?.knownFraction ? regionalMetric.source[lang] : t('国土数値情報 都市計画決定情報データ','MLIT city planning decisions'),[planningSource])
    if (national.state==='ready') {
      const added=rows[rows.length-1]
      if (classification) added.classification=classification
      const zone = national.layers.youto
      if (field === 'limits') {
        const fire = national.layers.bouka
        const hasLimits = zone.values.some(v=>v.properties.BCR?.trim() || v.properties.FAR?.trim())
        if (!fire.present && !hasLimits) added.status = 'ask'
        else if (!fire.present || zone.outside > 1e-8 || zone.values.some(v=>!v.properties.BCR?.trim() || !v.properties.FAR?.trim())) added.status = 'partial'
      }
      if (field === 'zone' && !zone.present) added.status = 'ask'
      if (field === 'zone' && zone.present && zone.metres === undefined) {
        if (zone.outside < 1e-8 && zone.values.length === 1) added.applies = true
        else if (zone.outside === 1 && !zone.values.length) added.applies = false
      }
      if (added.applies !== undefined) added.status = 'confirmed'
      added.date=national.retrievedAt
      added.sourceRefs=[{title:added.source,url:planningSource,date:added.date??''}]
    }
  }
  if (national) planningRow('zone')
  else row('planning',planning,regionalZone ?? t('公開データでは用途地域を確認できませんでした','Public data did not establish the zoning'),z?.knownFraction?'partial':'ask',z,t('現行の指定は窓口で確認','Confirm current designation with the office'))

  row('planning', planning, t('都市計画道路・公園などが敷地にかかるか確認', 'Check for planned roads, parks and other facilities'))
  function landRow(farm:boolean) {
    const r=e.landUse!
    const office=farm?t('農業委員会・農業振興担当','Agricultural committee and promotion office'):t('市町村の景観・自然環境担当','Municipal landscape and environment offices')
    row(farm?'farmland':'ordinance',office,landValue(r,farm,lang),r.state==='ready'?'partial':'ask',undefined,landBasis[lang],t('国土数値情報','MLIT National Land Numerical Information'),landSources)
    const added=rows[rows.length-1]
    if (r.state==='ready') {
      const years=[...new Set([...(r.layers[5]?.years??[]),...(r.layers[6]?.years??[])])].sort()
      const edition=years.length?t('（'+years.join('・')+'年度）',' (FY '+years.join(', ')+')'):''
      const titles=[t('国土数値情報 農業地域','MLIT agricultural regions')+edition,t('国土数値情報 自然公園地域','MLIT natural parks'),t('国土数値情報 自然保全地域','MLIT nature conservation areas')]
      added.sourceRefs=landSources.flatMap((url,i)=>farm===(i===0)?[{title:titles[i],url,date:r.retrievedAt??''}]:[])
      added.source=added.sourceRefs.map(ref=>ref.title).join(' / ')
    }
  }
  const farm = e.farmland?.state === 'detected'
  if (e.landUse) landRow(true)
  else row('farmland', t('農業委員会', 'Agricultural committee'), farm || e.farmlandChecked
    ? t(`OSMに農地の表示${farm ? 'あり' : 'なし'}（農地台帳ではありません）`, `OSM farmland overlap: ${farm ? 'mapped' : 'none mapped'} (not the farmland register)`) : unknown,
    farm || e.farmlandChecked ? 'partial' : 'ask', undefined, metric('farmland')?.formula[lang], osm, ['https://map.maff.go.jp/'])
  const forest = extras.forest
  const mapped = forest?.state==='ready'
  row('forest', t('都道府県・市町村の森林担当', 'Prefectural or municipal forestry office'),
    forest ? forestValue(forest,lang) : t('地域森林計画対象民有林・保安林か確認', 'Check regional forest plan and protected forest status'),
    mapped?'partial':'ask', undefined,
    t('約5万分の1の概略図。境界や現在の指定は窓口で確認してください。','Approximate 1:50,000 map. Verify boundaries and current designations with the office.'),
    mapped ? forestCredit[lang] : '', [forestSource,eadas])
  if (mapped) rows[3].sourceRefs=[{title:forestCredit[lang],url:forestSource,date:forest.retrievedAt}]
  for (const id of ['river', 'fill', 'heritage'] as const) {
    const item = surveyOffices[id]
    if (id === 'fill' && e.fill) {
      const published = 'shares' in e.fill
      row(id,item.office[lang],fillValue(e.fill,lang)+(e.earthwork ? t(' · 造成の規模（概算）：',' · Grading scale (rough): ')+earthworkLevelText[e.earthwork.level][lang] : ''),published ? 'estimate' : 'ask',undefined,fillBasis[lang],t('国土数値情報 盛土規制区域データ','MLIT embankment regulation zones'),[fillSource])
      if ('shares' in e.fill && e.fill.metres === undefined && ['1','2','outside'].includes(e.fill.state)) rows[5].applies = e.fill.state !== 'outside'
      if (rows[5].applies !== undefined) rows[5].status = 'confirmed'
      // No published zones for this municipality: nothing was read from the dataset, so cite nothing.
      rows[5].sourceRefs = 'shares' in e.fill ? [{title:rows[5].source,url:fillSource,date:e.fill.retrievedAt ?? ''}] : []
      continue
    }
    row(id, item.office[lang], item.questions.map(q => q[lang]).join(' '), 'ask', undefined, '', '', id === 'fill' ? ['https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A56-2025.html'] : [])
  }
  if (e.landUse) landRow(false)
  else row('ordinance', t('市町村の景観・自然環境担当', 'Municipal landscape and environment offices'), t('景観・自然保護の条例と対象区域を確認', 'Check local landscape and conservation restrictions'))
  if (national) planningRow('limits')
  else row('planning', planning, [limitValue, t('防火・準防火は要確認', 'Verify fire and quasi-fire zones')].filter(Boolean).join(' / '), mappedLimits || limits?.knownFraction ? 'partial' : 'ask', limits,t('現行の指定は窓口で確認','Confirm current designation with the office'))
  const roadNote = t('建築基準法上の道路種別・接道は建築指導担当に確認', 'Confirm statutory road classification and frontage with building control')
  const frontage = extras.frontage
  if (frontage) {
    row('building', t('建築指導担当','Building control office'), [
      frontage.metres === 0 ? t('敷地に接する道路あり','A road touches the parcel boundary') : t('最寄りの道路まで約'+Math.round(frontage.metres)+' m','Nearest road about '+Math.round(frontage.metres)+' m away'),
      !frontage.width && !frontage.category && t('幅員・種別は未確認','Width and type unverified'),
      frontage.width?.[lang],
      frontage.category?.[lang],
    ].filter(Boolean).join(' / '), 'partial', undefined, t('敷地周辺の地理院タイルで最寄りの道路。','Nearest road in GSI tiles near the parcel. ') + roadNote, t('国土地理院 ベクトルタイル','GSI vector tiles'), ['https://maps.gsi.go.jp/development/vt.html'])
    if (frontage.width || frontage.category) rows[9].note = [!frontage.width && t('幅員区分は未確認','Width class unverified'), !frontage.category && t('道路種別は未確認','Road category unverified')].filter(Boolean).join(' / ') || undefined
  } else {
    const missing = frontage === null ? t('敷地周辺で道路を確認できません','No nearby road found in the retrieved tiles')
      : t('前面道路のデータを取得できませんでした','Frontage road data could not be retrieved')
    row('building', t('建築指導担当','Building control office'), t('窓口に確認','Check with the office'), 'ask', undefined, missing+' · '+roadNote)
    if (frontage === undefined) rows[9].note = t('公開データ取得できず・要確認','Public data unavailable · verify with office')
  }
  const hazards = ['flood', 'surge', 'tsunami', 'debris', 'steep', 'landslip'].map(metric)
  const fault = metric('activeFault')
  const faultValue = !_site.ocean ? `${UI.activeFault[lang]}：${fault?.value[lang] ?? UI.faultUncovered[lang]}` : ''
  const hazardBasis = [t('公表された浸水・土砂災害の想定区域を確認','Based on published inundation and landslide hazard areas'), fault?.detail[lang]].filter(Boolean).join(' ')
  const hazardValues = hazards.map(m => m && m.label[lang] + ' ' + (m.surveyValue ?? m.value)[lang]).filter(Boolean)
  if (faultValue) hazardValues.push(faultValue)
  row('hazards', surveyOffices.hazards.office[lang], hazardValues.join(' / ') || unknown,
    hazards.every(m => m && m.knownFraction === 1) && _site.ocean ? 'confirmed' : [...hazards, fault].some(m=>m?.knownFraction) ? 'partial' : 'ask',
    hazards[0], hazardBasis, '', _site.ocean ? [] : [faultCatalog])
  const missingPower = e.powerFailed ? t('データを取得できませんでした（再試行できます）','Could not retrieve data (retry available)') : unknown
  const sub = e.nearestSupply
  const route = e.candidates?.find(c => c.kind === 'substation' && sub?.id && c.candidateId === sub.id)?.roadKm
  const describeStation = (asset:Nearest) => {
    const name = asset.registeredName ?? (asset.registeredName === undefined && asset.name !== asset.id ? asset.name : '')
    const voltage = asset.maxVoltage ?? asset.voltage
    return [name || t('名称の登録なし（OSM）','No name registered (OSM)'), voltage && voltage/1000+' kV',
      (/発電所$/u.test(name??'') || asset.power==='plant') && t('発電所構内の変電設備（OpenStreetMapの登録）','Substation on power plant grounds (OpenStreetMap record)'),
      (_site.ocean?t('敷地中心から直線','Straight line from parcel centre'):t('敷地境界から直線','Straight line from parcel boundary'))+' '+km(asset.km)].filter(Boolean).join(' · ')
  }
  const stationValues = []
  if (sub) stationValues.push(t('最寄りの変電所（電圧問わず）','Nearest at any voltage')+' · '+describeStation(sub))
  if (route != null) stationValues.push(t('敷地内の想定受電位置から道路沿いの目安','Estimated road route from the assumed receiving yard')+' '+km(route))
  const high = e.nearest66
  if (high && (!sub || high.id !== sub.id || high.coordinates.join() !== sub.coordinates.join())) {
    stationValues.push(t('66 kV以上で最寄り','Nearest at 66 kV or above')+' · '+describeStation(high))
  }
  row('utility', power, stationValues.join(' / ') || missingPower, stationValues.length ? 'partial' : 'ask', undefined,
    t('敷地境界から変電所までの直線距離。道路沿いは受電設備からの目安。','Straight distance from parcel boundary. Road estimate starts at the receiving yard.'), osm)
  row('utility', power, e.nearestTower ? km(e.nearestTower.km) : e.nearestLine ? t('鉄塔の位置は未確認（OpenStreetMapに鉄塔データなし）。敷地中心から送電線までの直線距離 約', 'Tower location unverified (no tower data in OpenStreetMap). Straight-line distance from parcel centre to line about ') + km(e.nearestLine.km) : e.gsiLineKm != null ? gsiLineLabel(e.gsiLineKm)[lang] : e.gsiLineKm===null ? gsiEmpty[lang] : missingPower,
    e.nearestTower || e.nearestLine || e.gsiLineKm !== undefined ? 'partial' : 'ask', undefined, e.nearestTower && e.towerFromBoundary ? t('敷地境界から鉄塔までの直線距離','Straight distance from parcel boundary to tower') : e.gsiFailed ? gsiFailure[lang] : e.gsiLineKm === null ? gsiEmpty[lang] : e.gsiLineKm !== undefined ? gsiBasis[lang] : t('敷地中心からの直線距離', 'Straight distance from parcel centre'), e.gsiLineKm !== undefined || e.gsiFailed ? t('国土地理院','GSI') : osm)
  row('fiber', t('通信事業者', 'Carrier'), t('光回線の引き込み可否・容量・別経路の有無', 'Check connection, capacity and route diversity'))
  row('services', surveyOffices.services.office[lang], t('上水道・公共下水道・都市ガスの前面道路での敷設状況を確認','Check water, public sewer and city gas mains in the frontage road'))
  const gsiTiles = 'https://maps.gsi.go.jp/development/vt.html'
  const osmReference = (asset: Nearest | null | undefined, date: string): SourceRef => ({
    title:osm, date, url:asset && /^(node|way|relation)\/\d+$/.test(asset.id) ? 'https://www.openstreetmap.org/'+asset.id : 'https://www.openstreetmap.org/copyright',
  })
  for (const r of rows) {
    if (r.status !== 'confirmed' && r.status !== 'partial' && r.status !== 'estimate') continue
    let sources = r.sourceRefs ?? []
    if (r.no === 3 && !e.landUse) sources = [osmReference(undefined,metric('farmland')?.retrievedAt ?? '')]
    if (r.no === 10) sources = frontage
      ? [{title:r.source,url:gsiTiles,date:frontage.retrievedAt ?? ''}]
      : [osmReference(e.nearestRoad,metric('road')?.retrievedAt ?? '')]
    if (r.no === 11) sources = [...hazards, fault].flatMap(m => m?.knownFraction && m.sourceUrl ? [{title:m.source[lang],url:m.sourceUrl,date:m.retrievedAt}] : [])
    if (r.no === 12) sources = [sub,high].flatMap(asset => asset ? [osmReference(asset,metric('substation66')?.retrievedAt ?? '')] : [])
    if (r.no === 13) sources = e.nearestTower || e.nearestLine
      ? [osmReference(e.nearestTower || e.nearestLine,metric('line')?.retrievedAt ?? '')]
      : [{title:t('国土地理院 ベクトルタイル','GSI vector tiles'),url:gsiTiles,date:e.gsiRetrievedAt ?? ''}]
    r.sourceRefs = sources
    r.date = sources.map(source => source.date).filter(Boolean).sort().at(-1) || r.date
  }
  const reply = (id: string) => {
    const r = records[id]
    if (!r || r.status !== 'answered' || r.beforeBoundary || !hasRecordedAnswer(r)) return ''
    const said = answerText(r)
    if (said) return said
    if (id === 'utility' && (r.capacityKva || r.energizationDate || r.contributionYen)) {
      return [r.capacityKva && r.capacityKva+' kVA',r.energizationDate,r.contributionYen && r.contributionYen+' JPY'].filter(Boolean).join(' / ')
    }
    return r.agentCalls?.filter(c => c.answers.length).map(c => c.answers.map(a => a.answer).join(' ')).join(' / ') || ''
  }
  for (const r of rows) {
    const id = r.inquiryId
    const recorded = id && reply(id)
    const answer = id && selectedRows(id, records[id]).includes(r.no) && recorded
    if (recorded && !answer) r.note = t('この項目への回答なし','No reply for this item')
    const water = r.no === 15 && selectedRows('water',records.water).includes(15) && reply('water')
    if (water) r.waterReply = {value:water,who:records.water.who,date:records.water.date,byMail:byMail(records.water)}
    if (!answer && !water) continue
    r.basis = [...new Set([r.value, r.basis, r.source])].filter(Boolean).join(' / ')
    r.value = [water && t('水道', 'Water') + ' ' + water, answer || (water && t('下水道・ガスは要確認', 'Sewer and gas unverified')), r.no === 11 && faultValue].filter(Boolean).join(' / ')
    const record = records[answer && id ? id : 'water']
    r.date = record.date || record.agentCalls?.filter(call=>call.answers.length).at(-1)?.date
    r.replyOffice = record.who
    r.replyByMail = byMail(record)
    r.source = t('照会の回答記録', 'Recorded inquiry reply')
    r.note = undefined
    r.applies = undefined
    r.status = 'answered'
  }
  for (const row of rows) {
    const check = row.no===4 ? records.forest?.mapCheck : row.no===15 ? records.services?.mapCheck : undefined
    if (check) row.note = [row.note,mapCheckNote(check,lang)].filter(Boolean).join('\n')
    if (row.no === 12 && _site.powerAnswer) row.note = [row.note, powerAnswerSummary(_site.powerAnswer, extras.powerAnswerMaxMonths, lang)].filter(Boolean).join('\n')
    if (row.no === 1 && e.separation) row.note = [row.note, `${separationTitle[lang]} · ${separationValue(e.separation, lang)}`].filter(Boolean).join('\n')
  }
  const hazardRow = rows.find(r => r.no === 11)
  if (hazardRow && hazardRow.status !== 'answered' && hazards.some(m=>m?.knownFraction && (m.knownVerdict === 'caution' || m.knownVerdict === 'fail'))) hazardRow.applies = true
  if (hazardRow) hazardRow.note = [hazardRow.note, t('液状化・内水は地図レイヤーで確認できます（判定には未使用）', 'Liquefaction and inland flooding can be viewed in the map layers. Neither is used in the assessment.')].filter(Boolean).join('\n')
  if(_site.registryParts && _site.boundaryBasis) for(const row of rows) row.basis += ' · '+_site.boundaryBasis[lang]
  return rows
}

export function usesPublicData(row:SurveyRow) {
  return row.status !== 'answered' && (!!row.sourceRefs?.length || row.status === 'confirmed' || row.status === 'estimate' || row.status === 'partial')
}

export function surveyReferences(rows:SurveyRow[],lang:Lang) {
  const references:string[] = []
  const cite = (ref:NonNullable<SurveyRow['sourceRefs']>[number]) => {
    const line = [ref.title,ref.url,ref.date && jstDate(ref.date)].filter(Boolean).join(' · ')
    if (!references.includes(line)) references.push(line)
    return text('出典','Source')[lang]+'['+(references.indexOf(line)+1)+']'
  }
  const notes = rows.map(r=>[r.note,...new Set((r.sourceRefs ?? []).map(cite))].filter(Boolean).join(' '))
  return {references,notes}
}

export function exportSurvey(rows: SurveyRow[], lang: Lang, csv = true, metadata: string[][] = []) {
  const {references,notes} = surveyReferences(rows,lang)
  const headers = [text('番号','No.'), text('項目','Item'), text('状況','Status'), text('内容','Value'), text('確認先','Office'), text('データ取得日／回答日','Retrieved / replied'), text('備考','Notes')].map(h => h[lang])
  return spreadsheet([...metadata, headers, ...rows.map((r,i) => [String(r.no), r.label, statuses[r.status][lang], r.value, r.status==='answered' ? r.replyOffice || '' : usesPublicData(r) ? text('公開データ（窓口未確認）','Public data (office unverified)')[lang] : '', (usesPublicData(r) || r.status==='answered') && r.date ? jstDate(r.date) : '', notes[i]]), ...references.map((line,i)=>[text('出典','Source')[lang]+'['+(i+1)+']',line])], csv)
}

export function spreadsheet(cells: string[][], csv = true) {
  return (csv ? '\ufeff' : '') + cells.map(line => line.map(value => {
    const flat = value.replace(/[\r\n\t]+/g, ' ').replace(/^(\s*[=+@-])/, "'$1")
    return csv ? '"' + flat.replaceAll('"','""') + '"' : flat
  }).join(csv ? ',' : '\t')).join('\r\n')
}

export function surveyFilename(name: string, date = new Date(), output: 'csv' | 'docx' = 'csv', lang:Lang='ja', number='') {
  const sanitize=(value:string)=>value.trim().replace(/[^\p{L}\p{M}\p{N}._ -]/gu, '_').slice(0,64)
  const safeName = sanitize(name)
  const title = output === 'docx' ? text('初期スクリーニング報告書','Initial screening report') : text('調査成果表','Survey results')
  return [title[lang],safeName,jstDate(date.toISOString(),'ja').replaceAll('-',''),sanitize(number)].filter(Boolean).join('_').replace(/[\s_]+/gu,'_')+'.'+output
}

export function downloadCsv(content: string, filename: string) {
  downloadFile(content,filename,'text/csv;charset=utf-8')
}

export function downloadFile(content:string, filename:string, type:string) {
  const url = URL.createObjectURL(new Blob([content], {type}))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
