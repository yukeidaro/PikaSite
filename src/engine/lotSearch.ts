import { featureCollection, union } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { addressRegion } from './addressLots'

export type RegistryLot = Feature<Polygon | MultiPolygon, Record<string,string>>
const separator = /番地?|[のノ－ー‐−–-]/gu
// The supplied archive example uses ASCII digits and a hyphen (412-3).
export const normalizeLot = (s:string) => s.normalize('NFKC').trim().replace(separator,'-').replace(/-$/,'')
// 丁目 numbers come as 「３丁目」 in the registry data and as 「三丁目」 or 「3丁目」 from people.
const kanjiDigits: Record<string, number> = {〇:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}
export function kanjiNumber(k:string) {
  if (!k.includes('十')) return Number([...k].map(c=>kanjiDigits[c]).join(''))
  const [tens, ones] = k.split('十')
  return (tens ? kanjiDigits[tens] : 1) * 10 + (ones ? kanjiDigits[ones] : 0)
}
const chomeDigits = (s:string) => s.replace(/([〇一二三四五六七八九十]+)丁目/g, (_,k:string)=>`${kanjiNumber(k)}丁目`)
const fold = (s:string) => chomeDigits(s.normalize('NFKC')).replace(/大字|小字|字|\s/g,'').replace(/ヶ/g,'ケ').replace(/ノ/g,'の')
export function parseLotQuery(input:string, municipalityCode?:string) {
  const value = input.trim().normalize('NFKC')
  const others = value.match(/\s*(?:ほか|他|外)\s*(\d+)\s*筆$/)
  const known = value.slice(0,others?.index ?? value.length).trim()
  const suffix = known.match(/\d+(?:(?:番地?|[のノー‐−–-])\d+)*(?:番地?)?(?:\s*[,、]\s*\d+(?:(?:番地?|[のノー‐−–-])\d+)*(?:番地?)?)*$/)
  const addressText = known.slice(0,suffix?.index ?? known.length).trim()
  const locality = addressText.slice(addressRegion(addressText)?.prefix.length ?? 0)
  const tokens = locality.split(/大字|小字|字|\s+/).filter(Boolean)
  return {addressText, municipalityCode, lotText: [suffix?.[0],others?.[0].trim()].filter(Boolean).join(' '), lots: [...new Set((suffix?.[0] ?? '').split(/[,、]/).filter(Boolean).map(normalizeLot))], tokens, unknown:Number(others?.[1] ?? 0)}
}
export const lotKey = (p:RegistryLot['properties']) => JSON.stringify(['市区町村コード','大字コード','丁目コード','小字コード','予備コード','地番'].map(k=>p[k] ?? ''))
export function confidence(p:RegistryLot['properties'], query:ReturnType<typeof parseLotQuery>) {
  if(query.municipalityCode && p.市区町村コード!==query.municipalityCode) return 'nearby'
  const city = p['市区町村名'] || ''
  const requested = addressRegion(query.addressText)
  if (requested && !requested.municipality.endsWith(city)) return 'nearby'
  const locality = city && query.addressText.includes(city)
    ? query.addressText.slice(query.addressText.lastIndexOf(city)+city.length) : query.addressText
  const [oaza,chome,aza] = ['大字名','丁目名','小字名'].map(k=>fold(p[k] || ''))
  const explicitAza = locality.replace(/^大字/,'').match(/^(.*?)(?:小字|字)(.+)$/)
  if(explicitAza) {
    const [,prefix,suffix] = explicitAza
    if (prefix && ![oaza,oaza+chome].includes(fold(prefix))) return 'nearby'
    // Some registry sheets carry no 小字名 at all; then the 大字 decides and the 字 cannot be checked.
    if (!aza) return prefix ? 'exact' : 'nearby'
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
  return {matches,suggestions,missing:query.lots.filter(n=>!matches.some(f=>normalizeLot(f.properties.地番)===n))}
}
