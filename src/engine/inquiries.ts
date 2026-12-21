import { farmHint } from './landUseData'
import { fillKinds } from './fillRegulation'
import { utilitySubject } from './powerLabels'
import { answerOnFile, powerAnswerSummary, reconfirmPower } from './powerAnswer'
import { demand } from './project'
import { lotNote } from './lots'
import { fiberQuestions, surveyOffices, phoneInquiry, type PhoneOffice } from './phoneInquiry'
import { lotsLabel, registryCheck } from './checklist'
import type { Assumptions, Evaluation, InquiryRecord, Lang, MunicipalData, MunicipalOffice, MunicipalRule, SavedSite, Site, Text } from '../types'
import { text } from '../types'
import { SCREENING } from '../config'
import { sitePlace } from './addressLots'
import { coordinates } from '../format'
import { area, centroid } from '@turf/turf'
import { inquiryFlags, isInzai, municipality, utility, utilityRegion } from './inquiryState'
import type { VoiceRequest } from './voiceCalls'
import { hasRecordedAnswer } from './inquiryAnswers'
import { earthworkSummary, roughM3 } from './earthwork'
export { inquiryProgress, isInzai, municipality, utility, utilityRegion } from './inquiryState'

export const INQUIRY_UI = {
  title: text('窓口への確認', 'Office checks'),
  mock: text('このアプリが勝手に電話やメールをすることはありません。メールは、調査成果表の「窓口への問い合わせメール」から、ご自身が確認して送信を押したときだけ、ご自身のGmailから送られます。AI通話はデモです。', 'This app never calls or emails an office on its own. Email goes from your own Gmail only when you review it and press Send in “Office inquiry emails”. The AI call is a demo.'),
  generic: text('汎用チェックリスト — 自治体の規則は未収録', 'Generic checklist — municipal rules not yet loaded'),
  sources: text('法規制の出典 — 印西市', 'Regulatory sources — Inzai City'),
  power: text('公表される系統連系空容量は発電側です。需要側の公開参考図も供給承諾ではありません。本スクリーニングは候補を除外できますが、受電余力を証明しません。受電可能容量・受電時期・工事費負担金は電力会社の回答で確認します。', 'Published grid-connection spare capacity is generation-side. Demand-side reference maps are not supply approval either. Screening can rule areas out, but cannot prove receiving capacity. Capacity, energization and the construction contribution charge require the utility reply.'),
}
export const STATUS_LABELS = {
  'not-asked': text('未照会', 'Not asked'), asked: text('照会中', 'In progress'),
  answered: text('回答済み', 'Answered'), blocked: text('保留', 'Blocked'),
}
export const emptyRecord = (): InquiryRecord => ({ status: 'not-asked', date: '', who: '', answer: '', gap: '', capacityKva: '', energizationDate: '', contributionYen: '' })
export type Inquiry = { id: PhoneOffice; topic: Text; office: Text; official?: MunicipalOffice; relatedOffices?: MunicipalOffice[]; why: Text; questions: Text[]; documents: Text[]; law: Text; rules: MunicipalRule[]; answerOnFile?: Text }
export const conceptGrossFloorArea = (result: Evaluation) => result.fit.floorAreaM2 + result.fit.features.features.filter(f => f.properties.role === 'admin').reduce((sum, f) => sum + area(f), 0)
export const municipalOfficeIds = {fire:'fire-0',water:'utilities-O01',planning:'development-O02'}
export function officialOfficeName(official:MunicipalData['offices'][number],role:Text) {
  const source = official.name+' '+official.division
  return text(source,source+' ('+role.en+')')
}
const planningQuestions=[
  text('データセンターを事務所や倉庫として建てられますか。','Can we build a data center as an office or warehouse?'),
  text('特別用途地区や地区計画の指定はありますか。','Are there special use districts or district plans?'),
  text('都市計画道路や公園が敷地にかかりますか。','Do planned roads or parks cross the site?'),
]
function knownZone(result:Evaluation) {
  return result.zoningNames || result.planning?.state==='ready' && result.planning.layers.youto.values.length
}
export function generateInquiries(site: Site, result: Evaluation, a: Assumptions, data?: MunicipalData | null): Inquiry[] {
  const requested = demand(result.fit, a, utilityRegion(site))
  const city = municipality(site)
  const local = isInzai(site) ? data : null
  const sheet = text('設備仕様書（容量・数量・冷却方式）', 'Equipment specifications (ratings, quantities, cooling)')
  const drawing = text('PikaSite配置図・検討書（概念図。必要に応じ別途添付）', 'PikaSite layout and report (concept; attach separately as needed)')
  const items: Inquiry[] = []
  const flags = inquiryFlags(result, a)
  const grossFloor = conceptGrossFloorArea(result)
  const add = (id: PhoneOffice, topic: Text, division: Text, why: Text, questions: Text[], law: Text, officeId: string | null, ruleIds: string[], second?: { id: string; division: Text }) => {
    const official = local?.offices.find(o => o.id === officeId)
    const other = local?.offices.find(o => o.id === second?.id)
    const role = id === 'utility' ? utility(site) : city.ja === '市町村' || id === 'forest' ? division : text(`${city.ja}${city.ja === '市町村' ? 'の' : ' '}${division.ja}`, `${city.en} ${division.en}`)
    const office = official ? officialOfficeName(official,role) : role
    const secondaryRole = second && (city.ja === '市町村' ? second.division :
      text(city.ja+' '+second.division.ja, city.en+' '+second.division.en))
    const secondary = secondaryRole && (other ? officialOfficeName(other,secondaryRole) : secondaryRole)
    const addressees = secondary ? text(office.ja+'・'+secondary.ja, office.en+' and '+secondary.en) : office
    items.push({ id, topic, office: addressees, relatedOffices: other ? [other] : [], official, why, questions, law, documents: [sheet, drawing], rules: local?.rules.filter(r => ruleIds.includes(r.id)) ?? [],
      ...(id === 'utility' && site.powerAnswer && { answerOnFile }) })
  }
  if (flags.fire) {
    add('fire', text('消防一次確認・設備配置', 'Fire preliminary check / equipment siting'), text('消防本部 予防課', 'Fire HQ / prevention division'),
      text(`蓄電池${a.batteryKwh === undefined ? '容量未入力' : `${a.batteryKwh} kWh`}、発電機${result.fit.generators}台の概念計画。設備単位・種別は窓口確認。`, `Concept battery ${a.batteryKwh === undefined ? 'capacity not entered' : `${a.batteryKwh} kWh`}; ${result.fit.generators} generators. Confirm equipment grouping and type with the office.`),
      [text('蓄電池のkWhの判定単位、出火・延焼防止の証明、届出、屋外離隔の適用と例外を教えてください。', 'What battery kWh grouping, fire / propagation certification, notifications and outdoor separation / exceptions apply?'),
        text(`蓄電池は建物から${a.batteryBuildingM}m・境界から${a.batteryBoundaryM}m、燃料は建物から${a.fuelBuildingM}m・境界から${a.fuelBoundaryM}mと仮定しています。この離隔で足りますか。発電機・変電設備の届出と、空地・保安距離の測定点も教えてください。`, `Are assumed battery-to-building / boundary ${a.batteryBuildingM} / ${a.batteryBoundaryM}m and fuel ${a.fuelBuildingM} / ${a.fuelBoundaryM}m sufficient? Confirm generator/transformer notifications and measurement points for open space and safety distances.`)],
      text('消防法・火災予防条例', 'Fire Service Act and local fire prevention ordinance'), municipalOfficeIds.fire, ['fire-2', 'fire-3', 'fire-5', 'fire-14'])
    add('fuel', text('危険物・燃料', 'Hazardous materials / fuel'), text('消防本部 危険物担当', 'Fire HQ / hazardous materials'),
      text(`燃料${a.fuelLitres ? a.fuelLitres + 'L' : '未定'}、蓄電池${a.batteryKwh ? a.batteryKwh + 'kWh' : '未定'}。品名・電解液・合算範囲は不明。`, `Fuel ${a.fuelLitres ?? 'not entered'}L, battery ${a.batteryKwh ?? 'not entered'}kWh. Fuel classification, electrolyte and aggregation scope unknown.`),
      [text('主タンク・デイタンク・配管・電解液の合算範囲、指定数量、許可または少量届出の要否、タンク区分、境界距離を教えてください。', 'Confirm aggregation of main / day tanks, piping and electrolyte, designated quantity, permits / small-quantity notification, tank classification and boundary distance.')],
      text('消防法・火災予防条例', 'Fire Service Act and local fire prevention ordinance'), 'fire-1', ['fire-15', 'fire-16', 'fire-17'])
  }
  if (flags.water) add('water', text('冷却水・給水', 'Cooling water / water supply'), text('水道担当', 'Water utility'),
    requested.itMw <= 0 ? undecidedScale : text(`${requested.itMw.toFixed(2)}MWの水冷計画。要求水量・近傍本管の引込可否・水圧は未確認。`, `Water-cooled ${requested.itMw.toFixed(2)}MW concept. Required water volume, nearby main connection and pressure unconfirmed.`),
    [text('地番に対応する水道事業者、本管の位置・口径・引込可否、ピーク水量・圧力、冷却塔の協議と費用を教えてください。', 'Confirm the provider for this lot, main location / diameter / tap feasibility, peak volume / pressure, cooling tower consultation and charges.')],
    text('水道法', 'Waterworks Act'), municipalOfficeIds.water, ['utilities-W02', 'utilities-W05', 'utilities-W08', 'utilities-W11'])
  add('planning', text('都市計画・用途', 'City planning / use'), text('都市計画担当', 'City planning division'),
    result.categories.find(c => c.id === 'regulation')?.metrics.find(m => m.id === 'zoning')?.value ?? text('用途未確認', 'Use unconfirmed'),
    knownZone(result) ? planningQuestions : [text('都市計画道路・公園などの都市計画施設が敷地にかかりますか。防火・準防火地域ですか。', 'Do planned roads, parks or other city planning facilities intersect the parcel? Is it in a fire or quasi-fire zone?'), text('現行の区域区分・用途地域・地区計画、データセンターの用途分類、建蔽率・容積率、市街化調整区域での立地可否を教えてください。', 'What current area classification, zoning / district plan, DC use class, coverage / FAR and controlled-area siting rules apply?')],
    text('都市計画法', 'City Planning Act'), municipalOfficeIds.planning, ['development-R10'])
  add('building', text('建築確認', 'Building confirmation'), text('建築担当', 'Building division'),
    grossFloor <= 0 ? undecidedScale : text(`概念延床（ホール＋管理棟）${grossFloor.toFixed(0)}m²・${a.facilityType === 'container' ? 1 : a.floors}階。構造・用途・コンテナの建築物該当性は未確認。`, `Concept gross floors (halls + admin) ${grossFloor.toFixed(0)}m² / ${a.facilityType === 'container' ? 1 : a.floors} storeys. Structure, use and container building classification unconfirmed.`),
    [text('前面道路の幅員、建築基準法上の道路種別、接道の状況を教えてください。', 'Please confirm frontage width, statutory road classification and access.'), text('建築物の用途分類、確認申請の担当（市・県・指定機関）、構造・防火区画・接道、コンテナの扱いを教えてください。', 'Confirm use classification, authority (city / prefecture / designated body), structure, fire compartments, frontage and container treatment.')],
    text('建築基準法', 'Building Standards Act'), 'development-O03', ['development-R17', 'development-R18'])
  add('development', text('開発許可・事前協議', 'Development permit / prior consultation'), text('開発許可担当', 'Development permit division'),
    text(`敷地${result.areaM2.toFixed(0)}m²。開発区域・区画形質変更・適用除外は未確認。`, `Parcel ${result.areaM2.toFixed(0)}m². Development area, land alteration and exemptions unconfirmed.`),
    [text('開発区域の範囲、区域区分、開発許可と市の要綱に基づく協議、提出図書と手順を教えてください。', 'Confirm development-area extent, area classification, permit / municipal-guidance consultation, documents and procedure.'),
      text('相談から許可までの順序と時期を教えてください。', 'What steps and timing should we plan for?')],
    text('都市計画法', 'City Planning Act'), 'development-O01', ['development-R02', 'development-R03', 'development-R07'])
  if (flags.earthwork) add('earthwork', text('造成・盛土/切土', 'Earthwork / cut and fill'), text('盛土・造成許可担当', 'Earthwork permit office'),
    text(`造成の一次確認（傾斜>${SCREENING.terrainCautionSlope}°・高低差>${SCREENING.terrainCautionReliefM}mは法定値ではない）。切土${a.cutHeightM ?? '未入力'}m / 盛土${a.fillHeightM ?? '未入力'}m。${result.earthwork ? earthworkSummary(result.earthwork).ja : ''}DEM高低差は造成高さではありません。`, `Preliminary earthwork screen (slope >${SCREENING.terrainCautionSlope}° / relief >${SCREENING.terrainCautionReliefM}m are not statutory thresholds). Cut ${a.cutHeightM ?? 'not entered'}m / fill ${a.fillHeightM ?? 'not entered'}m. ${result.earthwork ? earthworkSummary(result.earthwork).en + ' ' : ''}DEM relief is not cut / fill height.`),
    [text('規制区域に入るか、造成断面・崖の高さ・工事区域面積による許可の要否、開発許可によるみなし許可、相談先を教えてください。', 'Confirm regulated area, permits by section / cliff height / works area, deemed permit under development approval and responsible office.')],
    text('宅地造成及び特定盛土等規制法', 'Act on Regulation of Residential Land Development and Specific Embankments'), null, ['development-R21', 'development-R22', 'development-R23', 'development-R24'])
  add('ordinance', text('独自条例の確認', 'Local ordinance check'), text('都市計画担当', 'city planning section'),
    text('自治体ごとに決まりが異なり、防災に関する新しい決まりもできるため、毎回確認します。', 'Ask each time. Local rules vary, and towns can introduce new rules for disaster safety.'),
    [text('景観・自然保護の条例の対象ですか。', 'Which landscape or conservation rules apply here?'), text('この場所でこの規模の施設を計画しています。貴自治体が独自に制限している条例・要綱・ガイドラインはありますか。あれば名称と担当課を教えてください。', 'We are planning a facility of this size at this site. Are there local ordinances, rules or guidelines that limit what we can build? If so, please give their names and the offices in charge.')],
    text('自治体独自の決まり', 'Local rules'), 'development-O02', [], { id: 'development-O15', division: text('自然環境担当', 'natural environment section') })
  add('forest', text('森林の確認', 'Forest check'), text('森林担当（県または市町村）', 'forestry section at the prefecture or municipality'),
    text('区域の確認だけでも申請書が必要な県があります。', 'Some prefectures ask for a form even to check the boundary.'),
    [text('この土地は地域森林計画対象民有林（地域の森林計画に入る民有林）または保安林（保護のため指定された森林）ですか。確認に必要な書類を教えてください。', 'Is this land private woodland covered by the regional forest plan, or designated as protected forest? What papers do you need to check?')],
    text('森林の指定区域', 'Forest designations'), null, [])
  const mappedFarm = farmHint(result.landUse)
  add('farmland', text('農地の確認', 'Farmland check'), text('農業委員会', 'Agricultural committee'),
    result.farmland?.state === 'detected' ? text(`OSM農地重複${result.farmland.areaM2.toFixed(0)}m²。法的な農地判定ではありません。`, `OSM farmland overlap ${result.farmland.areaM2.toFixed(0)}m²; not a legal farmland determination.`) : text('敷地内農地は不明（OSMは農地台帳ではない）。', 'Farmland inside parcel unknown; OSM is not a farmland register.'),
    [...(mappedFarm ? [mappedFarm] : []),text('農業委員会へ：この土地を農業以外に使う場合、農地転用の手続きが必要ですか。必要なら許可区分を教えてください。', 'For the agricultural committee: would using this land for another purpose require a farmland conversion procedure? Which permit category applies?'),
      text('農業振興担当へ：ここは農用地区域（農業に使うため定めた区域）ですか。区域から除外できますか。申請の受付時期を教えてください。', 'For the agricultural promotion section: is this land in an area set aside for farming? Is exclusion possible and when are applications accepted?')],
    text('農地法', 'Agricultural Land Act'), 'development-O09', ['development-R33', 'development-R34', 'development-R35'], { id: 'development-O12', division: text('農業振興担当', 'agricultural promotion section') })
  add('utility', text('電力の供給側接続事前検討', 'Utility demand-side pre-consultation'), text('', ''), INQUIRY_UI.power,
    [site.powerAnswer
      ? reconfirmPower
      : requested.kva <= 0 ? text("受電できる容量の目安と時期を教えてください。","What capacity can you supply, and when?") : text(`希望受電は${requested.kva}kVA・${Math.round(requested.kw)}kW・${requested.voltage}です。受電可能容量、送電開始日、工事費負担金の概算・内訳・算定根拠を教えてください。`, `For ${requested.kva}kVA / ${Math.round(requested.kw)}kW / ${requested.voltage}, please reply with offered capacity, energization date and contribution charge estimate / breakdown / basis.`),
      text('最寄りの変電所名、鉄塔の位置、敷地からの距離を教えてください。', 'Please confirm the nearest substation name, tower location and distances to the site.'),
      text('正式申込の経路、供給ルート（本線・予備線）、段階増設、非常用発電機の非並列・並列に必要な追加検討を教えてください。', 'Confirm formal application route, supply / reserve circuits, phased growth and additional studies for non-parallel / parallel standby generation.')],
    text('電気事業法', 'Electricity Business Act'), 'utilities-O11', ['utilities-E03', 'utilities-M01', 'utilities-M02'])
  items.push({ id: 'fiber', topic: text('通信回線の確認', 'Fiber check'), office: text('通信事業者', 'Carrier'),
    why: text('必要な容量と別経路を確認します。', 'Check capacity and separate routes.'),
    questions: fiberQuestions, documents: [drawing], rules: [], law: text('回線の引き込み', 'Fiber installation') })
  for (const id of ['river', 'fill', 'heritage', 'hazards', 'services'] as const) {
    const entry = surveyOffices[id]
    const office = city.ja !== '市町村' && entry.office.ja.startsWith('市町村の')
      ? text(city.ja+' '+entry.office.ja.slice(4), city.en+' '+entry.office.en.replace(/^Municipal /i,''))
      : entry.office
    const inside = id === 'fill' && (result.fill?.state === '1' || result.fill?.state === '2') ? fillKinds[result.fill.state] : undefined
    const ew = result.earthwork
    // Give the office our rough scale, so the answer can say whether a permit applies.
    const scale = ew ? text(`標高データからの概算では、敷地全体を平らにすると最大で切土約${ew.maxCutM.toFixed(1)}m・盛土約${ew.maxFillM.toFixed(1)}m、土量は各約${roughM3(ew.cutM3)}m³になります。`, `A rough estimate from elevation data: levelling the whole parcel means up to about ${ew.maxCutM.toFixed(1)} m cut and ${ew.maxFillM.toFixed(1)} m fill, about ${roughM3(ew.cutM3).replace('100未満', '<100')} m³ each. `) : text('', '')
    const questions = inside ? [text(scale.ja + '計画している工事には許可や届出が必要ですか。対象となる面積や盛土・切土の高さを教えてください。',scale.en + 'Does the planned work require a permit or notification? What area and cut or fill height thresholds apply?')] : entry.questions
    items.push({ id, ...entry, questions, office, why: inside ? text('公開地図では'+inside.ja+'の内側です。','The public map places the parcel inside the '+inside.en+'.') : text('公開資料だけでは敷地への適用を確認できません。','The public records do not establish whether this applies to the parcel.'), documents: [drawing], law: entry.topic, rules: [] })
  }
  if (local) {
    const related: Record<string, string[]> = { building: ['development-O04', 'development-O05'], earthwork: ['development-O01', 'development-O06', 'development-O07'], water: ['utilities-O03', 'utilities-O08'] }
    for (const item of items) if (related[item.id]) item.relatedOffices = local.offices.filter(o => related[item.id]?.includes(o.id) && o.id !== item.official?.id)
  }
  if (!result.ocean) items.push({ id: 'lots', topic: lotsLabel, office: text('管轄の法務局', 'Competent Legal Affairs Bureau'),
    why: lotNote,
    questions: [registryCheck], law: text('不動産登記', 'Real property registration'), documents: [drawing], rules: [] })
  return items
}
function citySubject(site: Site, lang: Lang) {
  const city = municipality(site)
  return city.ja === '市町村' ? '' : city[lang] + ' · '
}
export const undecidedScale = text("規模は未定（配置の検討前）","Capacity is undecided pending layout review")
export function inquiryDraft(item: Inquiry, site: Site, result: Evaluation, a: Assumptions, lang: Lang, phone = false) {
  const requested = demand(result.fit, a, utilityRegion(site))
  if (phone) return phoneInquiry(item.id, site, lang, false, item.id==='farmland' && !!farmHint(result.landUse) || item.id==='fill' || item.id==='planning' && knownZone(result) ? item.questions : undefined).script
  const scale = (requested.itMw <= 0 ? text('規模は未定','Capacity is undecided') : requested.stated
    ? text(`希望IT ${requested.itMw} MW`, `Target IT ${requested.itMw} MW`)
    : text(`配置から算出したIT ${result.fit.itMw.toFixed(2)} MW（希望の規模は未入力）`, `IT from the layout ${result.fit.itMw.toFixed(2)} MW (no target entered)`))[lang]
  const place = [site.name[lang], coordinates(centroid(site.polygon).geometry.coordinates, lang)].filter(Boolean).join(' / ')
  const equipment = [
    [result.fit.moduleCount, 'コンテナ', ' containers'], [result.fit.generators, '台（発電機）', ' generators'],
    [result.fit.transformers, '台（変圧器）', ' transformers'], [a.batteryKwh, ' kWh（蓄電池）', ' kWh battery'],
    [a.fuelLitres, ' L（燃料）', ' L fuel'],
  ] as const
  const quantities = equipment.filter(([amount]) => amount && amount > 0).map(([amount, ja, en]) => amount + text(ja,en)[lang]).join(text('、', ', ')[lang]) || text('未定','Undecided')[lang]
  const t = (ja: string, en: string) => text(ja,en)[lang]
  const locality = sitePlace(site, lang)
  const values = [
    t('所在地：','Location: ') + place + ' / ' + locality,
    t('敷地：','Parcel: ') + result.areaM2.toFixed(0) + 'm² / ' + scale,
    item.id === "utility" && requested.kva > 0 && t(`希望受電：${requested.kva}kVA（${Math.round(requested.kw)}kW）、${requested.voltage}`, `Requested supply: ${requested.kva}kVA (${Math.round(requested.kw)}kW), ${requested.voltage}`),
    item.id === 'utility' && site.powerAnswer && powerAnswerSummary(site.powerAnswer, a.powerAnswerMaxMonths, lang),
    requested.itMw > 0 && (!requested.stated || requested.itMw === result.fit.itMw) && t('設備：','Equipment: ') + quantities,
    item.id === "utility" && t('希望受電時期：','Requested energization: ') + (a.supplyDate || t('未定','Undecided')),
    a.phasing && t('増設：','Phasing: ') + a.phasing,
  ].filter(Boolean).join('\n')
  const questions = item.questions.map(q => `- ${q[lang]}`).join('\n')
  const subjectPlace = citySubject(site,lang)
  const warning = t('計画は事前相談の段階です。','This project is at the preliminary consultation stage.')
  return lang === 'ja'
    ? `件名：${subjectPlace}${item.id === 'utility' ? utilitySubject.ja : 'データセンター候補地 ' + item.topic.ja + 'の事前相談'}\n${item.office.ja} 御中\n候補地の事前相談をお願いいたします。\n${warning}\n${values}\n確認事項：\n${questions}\n参考資料（提出要否を確認し別途添付）：${item.documents.map(d => d.ja).join('、')}\n必要資料と手続、上記への回答をお願いいたします。`
    : `Subject: ${subjectPlace}Data center site — ${item.topic.en}\nTo ${item.office.en}\nCould you advise us on the following points for this site?\n${warning}\n${values}\nQuestions:\n${questions}\nReference documents (confirm requirements; attach separately): ${item.documents.map(d => d.en).join(', ')}\nPlease reply with the requirements and answers above.`
}

export function inquiryCallRequest(item: Inquiry, site: Site, result: Evaluation, lang: Lang): VoiceRequest {
  const call = phoneInquiry(item.id, site, lang, true, item.id==='farmland' && !!farmHint(result.landUse) || item.id==='fill' || item.id==='planning' && knownZone(result) ? item.questions : undefined)
  const reference = {
    fire: ['fire-3', text('蓄電池の容量によっては届出が必要です。', 'Larger battery systems may need to be reported.')],
    fuel: ['fire-15', text('燃料の種類によって対象となる量が変わります。', 'The amount allowed depends on the type of fuel.')],
    development: ['development-R02', text('開発する広さによっては許可が必要です。', 'A permit may be needed depending on the area developed.')],
  } as const
  const rule = item.id === 'fire' || item.id === 'fuel' || item.id === 'development' ? reference[item.id] : undefined
  const prediction = rule && item.rules.some(entry => entry.id === rule[0]) ? rule[1][lang] : null
  return {
    office: item.official?.name ?? item.office[lang], division: item.official?.division ?? '', topic: call.topic, language: lang,
    site: { greeting: call.greeting, purpose: call.purpose, closing: call.closing, parcel_area_m2: Math.round(result.areaM2) },
    questions: call.questions.map((question, index) => ({ id: `${item.id}-${index + 1}`, text: question, prediction: index === 0 ? prediction : null })),
    documents: [],
  }
}

export function officeKey(id: string, site: Site) {
  if (id === 'utility') return utility(site).en
  const name = municipality(site).ja
  return name === '市町村' ? site.municipalityCode || site.id : name
}

export function answerLog(saved: SavedSite[], data?: MunicipalData | null) {
  return saved.flatMap(candidate => generateInquiries(candidate.site, candidate.evaluation, candidate.assumptions, data).flatMap(item => {
    const record = candidate.inquiries?.[item.id]
    return record && hasRecordedAnswer(record) ? [{ candidate, item, record, officeKey: officeKey(item.id, candidate.site) }] : []
  }))
}
