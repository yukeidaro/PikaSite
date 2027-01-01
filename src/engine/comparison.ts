import { FACILITY_LABELS, ASSUMPTION_FIELDS, PRIORITIES, priorityLabel } from '../config'
import { jstDate } from '../format'
import { CATEGORY_LABELS, tr } from '../i18n'
import { text, type Lang, type SavedSite } from '../types'
import { sitePlace } from './addressLots'
import { lotsLabel } from './checklist'
import { BEFORE_BOUNDARY, hasRecordedUtilityValues } from './inquiryAnswers'
import { inquiryIds, inquiryProgress } from './inquiryState'
import { lotText } from './lots'
import { capacityNote, projectDecision, targetMiss } from './project'
import { spreadsheet } from './deliverable'
import { isOverdue, overallOutcome } from './officeProgress'
import { fillPrefecture } from '../data'
import { areas, prefectures } from './requirements'
import { answerAge, oldAnswer } from './powerAnswer'

type Cell = {label:string; value:string; notes?:string[]; details?:string[]; className?:string}

/** Region of a candidate, e.g. 関東 · 千葉県, from its municipality code or address. */
export function regionOf(s:SavedSite,lang:Lang) {
  const code = fillPrefecture(s.site.municipalityCode, s.site.location.ja) ?? fillPrefecture(undefined, s.site.addressText ?? '')
  if (!code) return ''
  const area = areas.find(a=>Number(code) >= a.from && Number(code) <= a.to)
  const prefecture = prefectures.find(p=>p.id === code)
  return [area?.label[lang], prefecture?.label[lang]].filter(Boolean).join(' · ')
}

/** Earliest energization the utility offered, for sorting: yyyy-mm(-dd), or '' when unknown. */
export const energizationOf = (s:SavedSite) => s.site.powerAnswer?.energizationDate || s.inquiries?.utility?.energizationDate || ''

export function comparisonCells(s:SavedSite,lang:Lang,showUtility:boolean):Cell[] {
  const t = (ja:string,en:string) => text(ja,en)[lang]
  const {assumptions:a,evaluation:e} = s
  const reply = s.inquiries?.utility
  const decision = projectDecision(e,a,s.inquiries,lang)
  const target = a.targetStated ? targetMiss(e,a.targetMw,lang) || t('はい','Yes') : t('未入力','Not stated')
  const module = a.modules.find(m=>m.id === a.moduleId)
  const scenario = a.facilityType === 'container' ? `${module?.manufacturer ? module.manufacturer+' '+(module.model || module.name[lang])+' · ' : ''}${e.fit.moduleCount ?? 0} × ${module?.itKw ?? '—'} kW` : `${a.floors}F · ${a.rackKw} kW/rack`
  const cell = (label:string,value:string,extras?:Partial<Cell>):Cell => ({label,value,...extras})
  const ids = inquiryIds(e,a), today = jstDate(new Date().toISOString())
  const refused = ids.filter(id=>overallOutcome(id,s.inquiries?.[id]) === 'ng').length
  const overdue = ids.filter(id=>isOverdue(s.inquiries?.[id],today)).length
  const power = s.site.powerAnswer, maxMonths = a.powerAnswerMaxMonths
  const powerAge = answerAge(power?.answeredOn, maxMonths, today)
  const facts = s.matchFacts, fiber = s.inquiries?.fiber
  const fiberDate = fiber?.status === 'answered' || fiber?.answer ? fiber?.date : undefined
  const fiberAge = answerAge(fiberDate, maxMonths, today)
  const fiberValue = [facts?.fiberGbps != null && `${facts.fiberGbps} Gbps`, facts?.fiberRoutes != null && t(`${facts.fiberRoutes}経路`,`${facts.fiberRoutes} route${facts.fiberRoutes>1?'s':''}`)].filter(Boolean).join(' · ')
  return [
    cell(t('地域','Region'),regionOf(s,lang) || t('不明','Unknown')),
    cell(t('電力回答：容量 / 受電時期 / 回線','Power answer: capacity / energization / lines'),power
      ? [power.capacityKw != null ? power.capacityKw.toLocaleString(lang)+' kW' : '—',power.energizationDate || '—',power.lines != null ? t(`${power.lines}回線`,`${power.lines} line${power.lines>1?'s':''}`) : '—'].join(' / ')
      : t('回答なし','No answer'),{notes:power ? [power.answeredOn ? t(`回答日 ${power.answeredOn}`,`Answered ${power.answeredOn}`) : t('回答日不明','Answer date unknown'),
        powerAge.stale && oldAnswer[lang],
        power.lines === 2 && !s.site.poleNumbers?.line2 && t('2回線目の電柱番号が未入力','Pole number for line 2 missing')].filter((note):note is string=>!!note) : [],
        className:powerAge.stale ? 'stale-answer' : undefined}),
    cell(t('通信：帯域 / 経路','Fiber: bandwidth / routes'),fiberValue || t('未確認','Not confirmed'),{notes:[fiberDate && t(`回答日 ${fiberDate}`,`Answered ${fiberDate}`),fiberAge.stale && oldAnswer[lang]].filter((note):note is string=>!!note),
      className:fiberAge.stale ? 'stale-answer' : undefined}),
    cell(t('希望の規模が入るか','Fits target'),target),
    cell(priorityLabel[lang],PRIORITIES[a.scoringPriority ?? 'standard'][lang]),
    cell(lotsLabel[lang],lotText(e.siteLots)[lang]),
    cell(t('照会進捗','Inquiry progress'),inquiryProgress(ids.map(id=>({id})),s.inquiries,lang),{notes:[refused && t(`不可 ${refused}件`,`Not allowed ${refused}`),overdue && t(`期日超過 ${overdue}件`,`Overdue ${overdue}`)].filter((note):note is string=>!!note)}),
    cell(t('施設タイプ','Facility type'),FACILITY_LABELS[a.facilityType][lang]+(e.fit.moduleCount !== undefined ? ' · '+e.fit.moduleCount : '')),
    ...(showUtility ? [cell(t('電力会社回答：容量/受電時期/負担金','Utility reply: capacity / energization / charge'),hasRecordedUtilityValues(reply) && reply
      ? [reply.beforeBoundary && BEFORE_BOUNDARY[lang],(reply.capacityKva || '—')+' kVA',reply.energizationDate || '—',(reply.contributionYen || '—')+' JPY'].filter(Boolean).join(' / ') : '')] : []),
    cell(tr('summary',lang),decision.label,{className:'badge '+decision.verdict,notes:e.knockouts.slice(0,1).map(k=>k[lang])}),
    cell(tr('score',lang),e.score+'/100',{className:'comparison-score mono'+(e.knockouts.length ? ' reference' : ''),notes:e.knockouts.length ? [tr('referenceScore',lang)] : []}),
    cell(tr('capacity',lang),e.fit.itMw.toFixed(1)+' MW',{className:'mono',notes:[capacityNote(e,lang),e.knockouts.length ? tr('blockedCapacity',lang) : '',e.fit.platformWarning?.[lang] || ''].filter(Boolean)}),
    cell(t('既存道路・建物','Existing roads / buildings'),e.categories.find(c=>c.id === 'site')?.metrics.find(m=>m.id === 'existingFeatures')?.value[lang] ?? t('不明 — 現地確認','Unknown — check on site')),
    cell(tr('layout',lang),tr(e.fit.edited ? 'editedLayout' : 'generatedLayout',lang)),
    cell(tr('siteArea',lang),(e.areaM2/10000).toFixed(2)+' ha'),
    cell(tr('location',lang),sitePlace(s.site,lang)),
    cell(tr('completeness',lang),e.completeness+'%'),
    cell(tr('savedAssumptions',lang),scenario+' · PUE '+a.pue,{details:ASSUMPTION_FIELDS.map(f=>f.label[lang]+': '+(a.facilityType === 'container' && f.key === 'floors' ? 1 : a[f.key])+' '+f.unit)}),
    ...Object.entries(CATEGORY_LABELS).map(([id,label])=>{
      const category = e.categories.find(c=>c.id === id)
      return cell(label[lang],category ? category.score+' / '+category.weight : '—',{notes:category?.metrics.filter(m=>m.partial || m.verdict === 'unknown').map(m=>m.value[lang])})
    }),
    cell(tr('critical',lang),e.knockouts.map(r=>r[lang]).join(' ') || tr('noBlockers',lang)),
    cell(tr('evaluated',lang),jstDate(e.evaluatedAt,lang)+' JST'),
  ]
}

export function comparisonCsv(sites:SavedSite[],columns:Cell[][],lang:Lang) {
  const headers = [text('名称','Name'),text('希望IT(MW)','Target IT (MW)'),text('配置の上限(MW)','Layout limit (MW)')].map(h=>h[lang])
  return spreadsheet([[...headers,...(columns[0] ?? []).map(c=>c.label)],...sites.map((s,i)=>[
    s.site.name[lang],s.assumptions.targetStated ? String(s.assumptions.targetMw) : '',s.evaluation.fit.itMw.toFixed(1),
    ...columns[i].map(c=>[c.value,...c.notes ?? [],...c.details ?? []].filter(Boolean).join(' · ')),
  ])])
}
