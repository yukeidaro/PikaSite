import { displayLocality, sitePlace } from './addressLots'
import { centroid } from '@turf/turf'
import { demand } from './project'
import { utilityRegion } from './inquiryState'
import { powerAnswerSummary } from './powerAnswer'
import { text, type Assumptions, type Evaluation, type Lang, type Site, type Text, type UtilityArea } from '../types'

type Field = { section: string; label: string; category: string; required: boolean | null }
type Form = {
  guideUrl: string
  files: { url: string; kind: string; title: string; format: string }[]
  fields: Field[]
  summary: Record<'basis' | 'method' | 'who' | 'detail' | 'attachments', Text> & { limits?: Text }
  submission: { fee: string | null }
}
export type Forms = { sectionNames: Record<string, string>; note: { readDate: string }; utilities: Record<UtilityArea | 'occto', Form> }
export type DraftProps = { site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang; address?: string | null }
type Status = 'filled' | 'indicative' | 'missing'
export const statuses = {
  filled: text('入力済み', 'Filled in'), indicative: text('目安・仮', 'Indicative / provisional'), missing: text('要記入', 'Needs entry'),
}
export const fallbackNotice = text('供給区域を特定できないため、OCCTOの共通様式LP1を表示しています。', 'The service area is unknown. This draft uses the OCCTO common form LP1.')
export function formDraft(data: Forms, { site, result, assumptions, lang, address }: DraftProps, retailer = false) {
  const area = utilityRegion(site)
  const form = (area && data.utilities[area]) || data.utilities.occto
  const fallback = form === data.utilities.occto
  const fields = retailer && area === 'hokkaido' ? data.utilities.occto.fields : form.fields
  const requested = demand(result.fit, assumptions, area)
  const [lon, lat] = centroid(site.polygon).geometry.coordinates
  const knownAddress = !site.addressFromFile && site.addressText?.trim() && sitePlace(site,lang)
  const locality = site.addressFromFile && site.addressText ? sitePlace(site,lang) : displayLocality(address || site.reverseLocality || site.lotText)
  const entry = (value: string, status: Status) => ({ value, status })
  const poleField = (label: string) => ['電柱番号（最寄柱）', '引込柱'].includes(label)
  const pole = (line: 1 | 2) => {
    const value = line === 1 ? site.poleNumbers?.line1 : site.poleNumbers?.line2
    return value ? entry(value, site.powerAnswer?.beforeBoundary ? 'indicative' : 'filled') : entry(text(
      '現地の電柱札、または道路沿いの画像で番号を確認してください。', 'Check the pole tag on site or in street imagery.',
    )[lang], 'missing')
  }
  function fill(label: string) {
    if (['電気の使用住所（需要場所）', '電気の使用場所（需要場所）', '電気の使用場所住所'].includes(label)) {
      return knownAddress ? entry(knownAddress, 'filled') : entry((locality || lat.toFixed(5) + ', ' + lon.toFixed(5)) + ' · ' + text('住所は要記入', 'Enter address')[lang], 'indicative')
    }
    if (poleField(label)) return pole(1)
    switch (label) {
      case '契約電力':
      case '高圧供給／契約電力':
      case '契約電力_新規・変更後kW（自家補相当電力を含む）': {
        if (requested.kw <= 0) return entry(text('配置から算出できません。希望電力を記入してください。','Enter the requested power. The layout gives no capacity.')[lang], 'missing')
        const kw = Math.round(requested.kw) + ' kW'
        return requested.stated ? entry(kw, 'filled') : entry(kw + ' · ' + text('仮（配置から算出）', 'Provisional (from layout)')[lang], 'indicative')
      }
      case '供給電圧':
      case '高圧供給／供給電圧':
      case '供給電圧_新規・変更後':
        if (requested.voltage && requested.voltage !== '—') return entry(requested.voltage + ' · ' + text('目安', 'Indicative')[lang], 'indicative')
        break
      case '接続供給開始希望日':
        if (assumptions.supplyDate) return entry(assumptions.supplyDate, 'filled')
        break
      case '予備電力':
      case '高圧供給／予備電力':
      case '予備電力チェック（複数選択可）':
      case '予備A（予備線）':
      case '予備B(予備電源)': return entry(text('未定', 'Undecided')[lang], 'missing')
      case '用途':
      case '業種':
      case '使用用途':
      case '2【業種・用途について】': return entry(text('データセンター', 'データセンター (data center)')[lang], 'filled')
      case '申込内容': return entry(text('新設', '新設 (new supply)')[lang], 'filled')
    }
    return entry(text('ご自身で記入', 'Fill in yourself')[lang], 'missing')
  }
  const supplement = []
  if (!fields.some(field => poleField(field.label))) supplement.push({ label: text('電柱番号（1回線目）', 'Pole number (line 1)')[lang], ...pole(1) })
  if (site.powerAnswer?.lines === 2 || site.poleNumbers?.line2) supplement.push({ label: text('電柱番号（2回線目）', 'Pole number (line 2)')[lang], ...pole(2) })
  if (site.powerAnswer) supplement.push({ label: text('既存の電力回答（参考）', 'Utility answer on file (reference)')[lang],
    ...entry(powerAnswerSummary(site.powerAnswer, assumptions.powerAnswerMaxMonths, lang), 'indicative') })
  return { form, fallback, area, rows: fields.map(field => ({ ...field, ...fill(field.label) })), supplement }
}

export function exportRows(rows: { label: string; value: string }[], format: 'csv' | 'tsv') {
  const cell = (value: string) => {
    const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value
    return format === 'csv' ? '"' + safe.replaceAll('"', '""') + '"' : safe.replace(/[\r\n\t]+/g, ' ')
  }
  return rows.map(row => [row.label, row.value].map(cell).join(format === 'csv' ? ',' : '\t')).join(format === 'csv' ? '\r\n' : '\n')
}
