import { addressRegion } from './addressLots'
import { UTILITIES } from '../data/utilitySources'
import type { Assumptions, Evaluation, InquiryRecords, Lang, Site, Text, UtilityArea } from '../types'
import { text } from '../types'
import { hasRecordedAnswer } from './inquiryAnswers'

const SAMPLE_AREAS: Partial<Record<string, UtilityArea>> = {
  shiroi: 'kanto', sagamihara: 'kanto', tama: 'kanto', inzai: 'kanto', keihanna: 'kansai',
  osaka: 'kansai', ishikari: 'hokkaido', kitakyushu: 'kyushu', chubu: 'chubu',
}
export function municipality(site: Site): Text {
  const entered = addressRegion(site.addressText)
  if (entered) return text(entered.municipality, entered.municipality)
  if (site.municipality) {
    const region = addressRegion(site.municipality.ja)
    return region ? text(region.municipality, region.municipality) : site.municipality
  }
  if (site.municipalityCode && site.municipalityCode !== '12231') return text('市町村', 'Municipal')
  if (site.municipalityCode === '12231' || (site.id !== 'inzai-river' && /^inzai-/.test(site.id))) return text('印西市', 'Inzai City')
  const region = addressRegion(site.location.ja)
  if (region) return text(region.municipality, site.location.en)
  const ja = site.location.ja.match(/([^県都府道\s・]+[市町村])/)?.[1]
  return ja ? text(ja, site.location.en) : text('市町村', 'Municipal')
}
export function utilityRegion(site: Site): UtilityArea | undefined {
  if (site.utilityArea) return site.utilityArea
  if (site.id.startsWith('inzai-')) return 'kanto'
  const sample = SAMPLE_AREAS[site.id]
  if (sample) return sample
  // Leave prefectures with split service areas unresolved.
  const prefecture = site.municipalityCode?.slice(0, 2)
  const groups: [UtilityArea, string[]][] = [
    ['hokkaido', ['01']], ['tohoku', ['02','03','04','05','06','07','15']],
    ['kanto', ['08','09','10','11','12','13','14','19']], ['chubu', ['23']],
    ['hokuriku', ['16','17']], ['kansai', ['26','27','29','30']],
    ['chugoku', ['31','32','33','34','35']], ['shikoku', ['36','37','38','39']],
    ['kyushu', ['40','41','42','43','44','45','46']], ['okinawa', ['47']],
  ]
  return groups.find(([, codes]) => prefecture && codes.includes(prefecture))?.[0]
}
export function utility(site: Site): Text {
  const region = utilityRegion(site)
  return region ? UTILITIES[region] : text('地域の一般送配電事業者（供給区域を確認）', 'General transmission / distribution utility — confirm service area')
}
export const isInzai = (site: Site) => municipality(site).ja === '印西市'
export function inquiryFlags(result: Evaluation, a: Assumptions) {
  return {
    fire: result.fit.features.features.some(f => ['battery', 'generator', 'fuel'].includes(f.properties.role)),
    water: (a.facilityType === 'container' ? a.modules.find(m => m.id === a.moduleId)?.cooling : a.coolingType) === 'water',
    earthwork: !!(result.earthworkLikely || result.fit.platformWarning || a.cutHeightM !== undefined || a.fillHeightM !== undefined),
  }
}
export function inquiryIds(result: Evaluation, a: Assumptions) {
  const flags = inquiryFlags(result, a)
  return [...(flags.fire ? ['fire', 'fuel'] : []), ...(flags.water ? ['water'] : []), 'planning', 'building', 'development', ...(flags.earthwork ? ['earthwork'] : []), 'ordinance', 'forest', 'farmland', 'utility', 'fiber', 'river', 'fill', 'heritage', 'hazards', 'services', ...(!result.ocean ? ['lots'] : [])]
}
export function inquiryProgress(items: { id: string }[], records: InquiryRecords = {}, lang: Lang) {
  const done = items.filter(i => records[i.id]?.status === 'answered' && !records[i.id].beforeBoundary && hasRecordedAnswer(records[i.id])).length
  return lang === 'ja' ? `${items.length}件中${done}件回答済み` : `${done} of ${items.length} answered`
}
