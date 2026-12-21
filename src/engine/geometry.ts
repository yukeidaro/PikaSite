import { area, booleanDisjoint, booleanValid, booleanWithin, centroid, kinks, polygon } from '@turf/turf'
import type { Feature, Polygon, Position } from 'geojson'
import type { Site } from '../types'

export function rectangle(center: number[], widthM: number, heightM: number): Feature<Polygon> {
  const [lon, lat] = center
  const dx = widthM / (111320 * Math.cos(lat * Math.PI / 180)) / 2
  const dy = heightM / 110574 / 2
  return polygon([[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]])
}

export function validParcel(candidate: Feature<Polygon>) {
  if (!booleanValid(candidate) || kinks(candidate).features.length || area(candidate) < 1) return false
  const [outer, ...inner] = candidate.geometry.coordinates
  if (!inner.length) return true
  const shell = polygon([outer])
  const holes = inner.map(ring => polygon([ring]))
  return holes.every((hole, i) => booleanWithin(hole, shell) && holes.slice(i + 1).every(other => booleanDisjoint(hole, other)))
}

export function polygonFromVertices(vertices: Position[], holes: Position[][] = []): Feature<Polygon> | null {
  if (vertices.length < 3) return null
  if (vertices.some(position => position.length !== 2 || !position.every(Number.isFinite) || Math.abs(position[0]) > 180 || Math.abs(position[1]) > 85)) return null
  const candidate = polygon([[...vertices, vertices[0]], ...holes])
  return validParcel(candidate) ? candidate : null
}

export function localProjection(origin: Position) {
  const scaleX = 111320 * Math.cos(origin[1] * Math.PI / 180)
  const scaleY = 110574
  return {
    toXY: (p: Position): [number, number] => [(p[0] - origin[0]) * scaleX, (p[1] - origin[1]) * scaleY],
    toLonLat: (p: Position): Position => [p[0] / scaleX + origin[0], p[1] / scaleY + origin[1]],
  }

}

export function scaleParcel(site: Feature<Polygon>, scale: number): Feature<Polygon> {
  const projection = localProjection(centroid(site).geometry.coordinates)
  return polygon(site.geometry.coordinates.map(ring => ring.map(position => {
    const [x, y] = projection.toXY(position)
    return projection.toLonLat([x * scale, y * scale])
  })))
}

export function orientedBounds(site: Feature<Polygon>) {
  const projection = localProjection(centroid(site).geometry.coordinates)
  const ring = site.geometry.coordinates[0].slice(0, -1).map(projection.toXY)
  let angle = 0, boxArea = Infinity
  for (let i = 0; i < ring.length; i++) {
    const next = ring[(i + 1) % ring.length]
    const candidate = -Math.atan2(next[1] - ring[i][1], next[0] - ring[i][0])
    const rotated = ring.map(p => [p[0] * Math.cos(candidate) - p[1] * Math.sin(candidate), p[0] * Math.sin(candidate) + p[1] * Math.cos(candidate)])
    const size = (Math.max(...rotated.map(p => p[0])) - Math.min(...rotated.map(p => p[0]))) * (Math.max(...rotated.map(p => p[1])) - Math.min(...rotated.map(p => p[1])))
    if (size < boxArea) { boxArea = size; angle = candidate }
  }
  return { angle, boxArea, ring, projection }
}

export function revisedSite(site: Site, revised: Site): Site {
  revised = { ...revised, addressFromFile:site.addressFromFile, addressText: site.addressText, lotText: site.lotText,
    powerAnswer: site.powerAnswer && { ...site.powerAnswer, beforeBoundary: true }, poleNumbers: site.poleNumbers, importNotes: site.importNotes }
  // A bundled sample stays reusable; its edited copy can still find the original replies.
  if (!site.id.startsWith('parcel-')) return { ...revised, parentSiteId: site.id }
  return { ...revised, id: site.id, name: site.name, parentSiteId: site.parentSiteId, boundaryBasis: site.registryParts ? undefined : site.boundaryBasis }
}
