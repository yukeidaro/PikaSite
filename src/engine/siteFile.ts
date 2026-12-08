import { validParcel } from './geometry'
import { area, featureCollection, union, polygon } from '@turf/turf'
import type { Geometry, Feature, FeatureCollection, Position } from 'geojson'
import { text, type Site, type Evaluation, type Lang } from '../types'

const errors = {
  fileSize: text('ファイルは10 MiBまでです。', 'File limit is 10 MiB.'),
  format: text('KML、KMZ、GeoJSONを選んでください。', 'Choose a KML, KMZ or GeoJSON file.'),
  empty: text('ファイルに区画がありません。', 'The file contains no parcel.'),
  invalid: text('区画を読めません。3点以上で閉じた境界を確認してください。', 'Check the file and its boundary. It needs at least three points and a closed ring.'),
  bounds: text('区画が日本の範囲外です。', 'The parcel is outside Japan’s bounds.'),
  size: text('区画は0.1〜100 haで指定してください。', 'Choose a parcel between 0.1 and 100 ha.'),
  large: text('KMZ内のKMLが大きすぎます。区画だけを書き出してください。', 'KML in this KMZ is too large. Export just the parcel and try again.'),
  archive: text('KMZの中のKMLを読めません。', 'Could not read KML in the KMZ.'),
}
class SiteFileError extends Error {
  constructor(readonly key: keyof typeof errors) { super(key) }
}
export function siteFileMessage(error: unknown) {
  return errors[error instanceof SiteFileError ? error.key : 'invalid']
}
type Part = { name: string; rings: Position[][] }
function parts(node: Geometry | Feature | FeatureCollection | null, name = ''): Part[] {
  switch (node?.type) {
    case 'Polygon': return [{ name, rings: node.coordinates }]
    case 'MultiPolygon': return node.coordinates.map(rings => ({ name, rings }))
    case 'Feature': return parts(node.geometry, String(node.properties?.name ?? name))
    case 'GeometryCollection': return node.geometries.flatMap(child => parts(child, name))
    case 'FeatureCollection': return node.features.flatMap(child => parts(child, name))
    default: return []
  }
}
function kmlParts(source: string): Part[] {
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new SiteFileError('invalid')
  return Array.from(doc.getElementsByTagNameNS('*', 'Polygon'), shape => {
    let parent = shape.parentNode as Element | null
    while (parent && parent.localName !== 'Placemark') parent = parent.parentNode as Element | null
    const name = parent?.getElementsByTagNameNS('*', 'name')[0]?.textContent ?? ''
    if (shape.getElementsByTagNameNS('*', 'outerBoundaryIs').length !== 1) throw new SiteFileError('invalid')
    const rings = ['outerBoundaryIs', 'innerBoundaryIs'].flatMap(tag => Array.from(shape.getElementsByTagNameNS('*', tag), boundary => {
      const value = boundary.getElementsByTagNameNS('*', 'coordinates')[0]?.textContent?.trim()
      if (!value) throw new SiteFileError('invalid')
      return value.split(/\s+/).map(tuple => tuple.split(',').map(n => n.trim() ? Number(n) : NaN))
    }))
    return { name, rings }
  })
}
export function parseSite(source: string, extension: string) {
  if (!source.trim()) throw new SiteFileError('empty')
  if (!['kml', 'json', 'geojson'].includes(extension)) throw new SiteFileError('format')
  const entries = extension === 'kml' ? kmlParts(source) : parts(JSON.parse(source))
  return validatedParts(entries)
}
function validatedParts(entries: Part[]) {
  if (!entries.length) throw new SiteFileError('empty')
  return entries.map(({ name, rings }) => {
    const shape = polygon(rings.map(ring => ring.map(position => {
      if (!Array.isArray(position) || position.length < 2 || !position.every(Number.isFinite)) throw new SiteFileError('invalid')
      const [lon, lat] = position
      if (lon < 122 || lon > 154 || lat < 20 || lat > 46) throw new SiteFileError('bounds')
      return [lon, lat]
    })))
    if (!validParcel(shape)) throw new SiteFileError('invalid')
    const hectares = area(shape) / 10000
    if (entries.length === 1 && (hectares < .1 || hectares > 100)) throw new SiteFileError('size')
    return { shape, name, hectares }
  })
}
export function combinedSite(entries: ReturnType<typeof parseSite>): { shape: Site['polygon'] | null; reason?: ReturnType<typeof text> } {
  try {
    const merged = union(featureCollection(entries.map(entry => entry.shape)))
    if (merged?.geometry.type !== 'Polygon') {
      return { shape: null, reason: text('区画が辺でつながっていません。', 'Parcels do not share an edge or overlap.') }
    }
    const shape = polygon(merged.geometry.coordinates)
    const hectares = area(shape) / 10000
    if (hectares < .1 || hectares > 100) return { shape: null, reason: errors.size }
    if (validParcel(shape)) return { shape }
  } catch { /* Keep the original parcels available for selection. */ }
  return { shape: null, reason: text('結合した境界が無効です。', 'The joined boundary is invalid.') }
}
export async function readSite(file: File) {
  if (file.size > 10 * 1024 * 1024) throw new SiteFileError('fileSize')
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!['kml', 'geojson', 'json', 'kmz'].includes(extension)) throw new SiteFileError('format')
  if (extension !== 'kmz') return parseSite(await file.text(), extension)
  const { unzipSync } = await import('fflate')
  try {
    let bytes = 0
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: entry => {
      if (!/\.kml$/i.test(entry.name)) return false
      bytes += entry.originalSize
      if (bytes > 16 * 1024 * 1024) throw new SiteFileError('large')
      return true
    } })
    const documents = Object.entries(entries)
    if (!documents.length) throw new SiteFileError('archive')
    return validatedParts(documents.flatMap(([name, content]) =>
      kmlParts(new TextDecoder().decode(content)).map(part => ({ ...part, name: part.name || (documents.length > 1 ? name : '') }))))
  } catch (error) {
    throw error instanceof SiteFileError ? error : new SiteFileError('archive')
  }
}
export function exportKml(site: Site, result: Evaluation | null, lang: Lang) {
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const coords = (points: Position[]) => '<coordinates>' + points.map(p => p.join(',')).join(' ') + '</coordinates>'
  const mark = (name: string, geometry: string) => '<Placemark><name>' + escape(name) + '</name>' + geometry + '</Placemark>'
  const rings = site.polygon.geometry.coordinates.map((ring, i) => {
    const tag = i ? 'innerBoundaryIs' : 'outerBoundaryIs'
    return '<' + tag + '><LinearRing>' + coords(ring) + '</LinearRing></' + tag + '>'
  }).join('')
  const routes = result?.candidates ?? (result?.gridEstimate ? [result.gridEstimate] : [])
  const lines = routes.map(route => {
    const name = route.candidateName || route.label?.[lang] || text('引き込み候補', 'Connection candidate')[lang]
    const line = (label: string, points: Position[]) => mark(name + ' · ' + label, '<LineString>' + coords(points) + '</LineString>')
    return line(text('直線', 'Straight line')[lang], route.straight) +
      (route.road ? line(text('道路沿いの候補', 'Road route candidate')[lang], route.road) : '')
  })
  return '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
    mark(site.name[lang], '<Polygon>' + rings + '</Polygon>') + lines.join('') + '</Document></kml>'
}
