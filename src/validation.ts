import { addressRegion, withRegion } from './engine/addressLots'
import type { Geometry } from 'geojson'
import { text, type Assets } from './types'

export type ZoningProperties = { code?: number; coverage?: number; far?: number }
export function zoningProperties(value: unknown): ZoningProperties {
  if (!isRecord(value)) return {}
  const numeric = (key: string, max: number) => {
    const raw = value[key]
    if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw))) return undefined
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 && n <= max ? n : undefined
  }
  const code = numeric('A29_004', 13)
  return { code: code !== undefined && Number.isInteger(code) ? code : undefined, coverage: numeric('A29_006', 100), far: numeric('A29_007', 2000) }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
export type AddressResult = { geometry: { coordinates: [number, number] }; properties: { title: string; addressCode: string } }
function assertAddresses(value: unknown): asserts value is AddressResult[] {
  if (!Array.isArray(value)) throw new Error('Invalid GSI address-search response: expected array')
  for (const entry of value) {
    if (!isRecord(entry) || !isRecord(entry.geometry) || !position(entry.geometry.coordinates)
      || entry.geometry.coordinates.length !== 2 || Math.abs(entry.geometry.coordinates[1]) > 85
      || !isRecord(entry.properties) || typeof entry.properties.title !== 'string' || !entry.properties.title.trim()
      || typeof entry.properties.addressCode !== 'string') throw new Error('Invalid GSI address-search result')
  }
}
export function validateAddresses(value: unknown): AddressResult[] {
  assertAddresses(value)
  return value
}
export function validateReverseAddress(value: unknown) {
  if (!isRecord(value) || !isRecord(value.results) || typeof value.results.lv01Nm !== 'string' || !value.results.lv01Nm.trim()
    || typeof value.results.muniCd !== 'string' || !/^(0[1-9]|[1-3]\d|4[0-7])\d{3}$/.test(value.results.muniCd)) throw new Error('Invalid GSI reverse-geocoder locality / municipality code')
  const code = value.results.muniCd
  const locality = value.results.lv01Nm.trim()
  const municipality = code === '12231' ? text('印西市','Inzai City') : undefined
  return {code, municipality, address: municipality ? withRegion(locality,addressRegion('千葉県'+municipality.ja)) : locality}

}
const position = (value: unknown): value is number[] => Array.isArray(value) && value.length >= 2 && value.length <= 3
  && value.every(n => typeof n === 'number' && Number.isFinite(n)) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90
const line = (value: unknown): boolean => Array.isArray(value) && value.length >= 2 && value.every(position)
const ring = (value: unknown): boolean => Array.isArray(value) && value.length >= 4 && value.every(position)
  && value[0][0] === value[value.length - 1][0] && value[0][1] === value[value.length - 1][1]
const polygon = (value: unknown): boolean => Array.isArray(value) && value.length > 0 && value.every(ring)
function geometry(value: unknown): value is Geometry {
  if (!isRecord(value)) return false
  const c = value.coordinates
  switch (value.type) {
    case 'Point': return position(c)
    case 'MultiPoint': return Array.isArray(c) && c.length > 0 && c.every(position)
    case 'LineString': return line(c)
    case 'MultiLineString': return Array.isArray(c) && c.length > 0 && c.every(line)
    case 'Polygon': return polygon(c)
    case 'MultiPolygon': return Array.isArray(c) && c.length > 0 && c.every(polygon)
    default: return false
  }
}
function assertGeoJSON(value: unknown, kind: 'power' | 'zoning'): asserts value is Assets {
  if (!isRecord(value) || value.type !== 'FeatureCollection' || !Array.isArray(value.features)) throw new Error(`Invalid ${kind} GeoJSON: expected FeatureCollection`)
  for (const [index, feature] of value.features.entries()) {
    if (!isRecord(feature) || feature.type !== 'Feature' || !isRecord(feature.properties) || !geometry(feature.geometry)) throw new Error(`Invalid ${kind} GeoJSON feature ${index}: properties / geometry`)
    for (const key of kind === 'power' ? ['power', 'voltage', 'name', 'operator', 'highway'] : []) {
      if (feature.properties[key] !== undefined && typeof feature.properties[key] !== 'string' && !(key === 'voltage' && typeof feature.properties[key] === 'number')) throw new Error(`Invalid ${kind} property ${key} at feature ${index}`)
    }
    if (kind === 'power' && feature.properties.power === 'tower' && feature.geometry.type !== 'Point') throw new Error('Invalid power tower geometry')
    if (kind === 'zoning' && !['Polygon', 'MultiPolygon'].includes(feature.geometry.type)) throw new Error(`Invalid zoning geometry at feature ${index}`)
  }
}
export function validateGeoJSON(value: unknown, kind: 'power' | 'zoning'): Assets {
  assertGeoJSON(value, kind)
  return value
}
