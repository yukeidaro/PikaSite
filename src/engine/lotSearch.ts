import { featureCollection, union } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { addressRegion } from './addressLots'

export type RegistryLot = Feature<Polygon | MultiPolygon, Record<string,string>>
const separator = /番地?[のノ]?|(?<=\d)[のノ]|[－ー‐−–-]/gu
// The supplied archive example uses ASCII digits and a hyphen (412-3).
export const normalizeLot = (s:string) => s.normalize('NFKC').trim().replace(separator,'-').replace(/-+/g,'-').replace(/-$/,'')
// 丁目 numbers come as 「３丁目」 in the registry data and as 「三丁目」 or 「3丁目」 from people.
const kanjiDigits: Record<string, number> = {〇:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}
export function kanjiNumber(k:string) {
  if (!k.includes('十')) return Number([...k].map(c=>kanjiDigits[c]).join(''))
  const [tens, ones] = k.split('十')
  return (tens ? kanjiDigits[tens] : 1) * 10 + (ones ? kanjiDigits[ones] : 0)
}
const foldText = (s:string) => s.normalize('NFKC').replace(/\s/g,'')
  .replace(/([〇一二三四五六七八九十]+)(?=丁目|条|線|地割)/g, (_,k:string)=>String(kanjiNumber(k)))
  .replace(/ヶ/g,'ケ').replace(/ヵ/g,'カ').replace(/[ノ之]/g,'の')
const fold = (s:string) => foldText(s).replace(/大字|小字|字/g,'')
const lotPattern = String.raw`(?:[甲乙丙丁戊]|(?<![ァ-ヺー])[ァ-ヺ])?\d+(?:(?:番地?[のノ]?|[のノー‐−–-])\d+)*(?:番地?)?`
const lotSuffix = new RegExp(String.raw`${lotPattern}(?:\s*[,、]\s*${lotPattern})*$`, 'u')
export function parseLotQuery(input:string, municipalityCode?:string) {
  const value = input.trim().normalize('NFKC')
  const others = value.match(/\s*(?:ほか|他|外)\s*(\d+)\s*筆$/)
  const known = value.slice(0,others?.index ?? value.length).trim()
  let suffix = known.match(lotSuffix)
  let addressText = known.slice(0,suffix?.index ?? known.length).trim()
  let locality = addressText.slice(addressRegion(addressText)?.prefix.length ?? 0)
  // A one-katakana 大字 (e.g. 旭市イ) typed straight before the number is the locality, not a lot prefix:
  // when taking the kana as a lot prefix would leave nothing after the municipality, give it back.
  if (suffix && (addressRegion(addressText) ? !locality : /[市区町村]$/.test(addressText)) && /^[ァ-ヺ]\d/.test(suffix[0])) {
    const rest = known.slice(suffix.index!+1)
    suffix = rest.match(lotSuffix)
    const offset = known.length-rest.length
    addressText = known.slice(0,suffix ? offset+suffix.index! : known.length).trim()
    locality = addressText.slice(addressRegion(addressText)?.prefix.length ?? 0)
  }
  const tokens = locality.split(/大字|小字|字|\s+/).filter(Boolean)
  return {addressText, municipalityCode, lotText: [suffix?.[0],others?.[0].trim()].filter(Boolean).join(' '), lots: [...new Set((suffix?.[0] ?? '').split(/[,、]/).filter(Boolean).map(normalizeLot))], tokens, unknown:Number(others?.[1] ?? 0)}
}
export const lotKey = (p:RegistryLot['properties']) => JSON.stringify(['市区町村コード','大字コード','丁目コード','小字コード','予備コード','地番'].map(k=>p[k] || p[k.replace('コード','名')] || ''))
function localityText(p:RegistryLot['properties'],address:string) {
  const city = foldText(p.市区町村名 || '').replace(/^.+?郡(?=.+[町村]$)/,'')
  const full = foldText(address)
  const index = city ? full.indexOf(city) : -1
  return index < 0 ? full : full.slice(index+city.length)
}
function azaParts(locality:string) {
  return locality.replace(/^大字/,'').match(/^(.*?)(?:小字|字)(.+)$/)
}
export function uncheckedAza(p:RegistryLot['properties'],address:string) {
  return !p.小字名 && !!azaParts(localityText(p,address))?.[1]
}
export function omittedAza(p:RegistryLot['properties'],address:string) {
  const local = fold(localityText(p,address))
  const oaza = fold(p.大字名 || '')
  return !!p.小字名 && [oaza,oaza+fold(p.丁目名 || '')].includes(local)
}
export function confidence(p:RegistryLot['properties'], query:ReturnType<typeof parseLotQuery>) {
  if(query.municipalityCode && p.市区町村コード!==query.municipalityCode) return 'nearby'
  const locality = localityText(p,query.addressText)
  const [oaza,chome,aza] = ['大字名','丁目名','小字名'].map(k=>fold(p[k] || ''))
  const explicitAza = azaParts(locality)
  if(explicitAza) {
    const [,prefix,suffix] = explicitAza
    if (!prefix) return [oaza,oaza+chome,aza].includes(fold(suffix)) ? 'exact' : 'nearby'
    if (![oaza,oaza+chome].includes(fold(prefix))) return 'nearby'
    // Some registry sheets carry no 小字名 at all; then the 大字 decides and the 字 cannot be checked.
    if (!aza) return 'exact'
    if (fold(suffix)!==aza) return 'nearby'
    return 'exact'
  }
  const local = fold(locality)
  const candidates = [oaza,oaza+chome,oaza+aza,oaza+chome+aza]
  return local && candidates.includes(local) ? 'exact' : 'nearby'
}
export function matchLots(features: RegistryLot[], query:ReturnType<typeof parseLotQuery>) {
  const groups = new Map<string, RegistryLot[]>()
  for (const f of features) {
    if (!query.lots.includes(normalizeLot(f.properties.地番 || ''))) continue
    const key = lotKey(f.properties)
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(f)
  }
  const matches:RegistryLot[] = [], suggestions:RegistryLot[] = []
  for (const group of groups.values()) {
    const f = group[0]
    const geometry = group.length===1 ? f.geometry : union(featureCollection(group))?.geometry
    if (geometry) (confidence(f.properties,query)==='exact' ? matches : suggestions).push({...f,geometry})
  }
  const ambiguous = query.lots.filter(number=>{
    const azas = matches.filter(f=>normalizeLot(f.properties.地番)===number && omittedAza(f.properties,query.addressText))
    return new Set(azas.map(f=>f.properties.小字名)).size>1
  })
  return {matches,suggestions,ambiguous,missing:query.lots.filter(n=>!matches.some(f=>normalizeLot(f.properties.地番)===n))}
}
