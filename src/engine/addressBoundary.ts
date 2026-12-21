import { area, booleanPointInPolygon } from '@turf/turf'
import type { Position } from 'geojson'
import { loadPower, loadRegistryLots } from '../data'
import { text } from '../types'
import { pickBlock } from './features'
import { rectangle } from './geometry'

export async function bundledAddressLot(position: Position, signal?: AbortSignal, entered?: string) {
  const [lon, lat] = position
  const d = 0.015
  const lots = await loadRegistryLots([lon - d, lat - d, lon + d, lat + d], signal)
  if (!lots?.length) return
  const { confidence, normalizeLot, parseLotQuery } = await import('./lotSearch')
  const query = entered && parseLotQuery(entered)
  const away = (f: (typeof lots)[number]) => {
    const [x, y] = f.geometry.coordinates[0][0]
    return (x - lon) ** 2 + (y - lat) ** 2
  }
  const named = query && query.lots[0] && lots.filter(f => normalizeLot(f.properties.地番) === query.lots[0] && confidence(f.properties, query) === 'exact')
    .sort((a, b) => away(a) - away(b))[0]
  const here = named || lots.find(f => booleanPointInPolygon(position, f))
  if (here && (named || area(here) >= 1000)) return { here, named: !!named }
}

export async function addressBoundary(position: Position, rectangleHa: number, external: boolean, signal?: AbortSignal) {
  const footprint = rectangle(position, 100, 100)
  // Bundled surroundings first; wait for live OSM only when nothing is bundled here, and at most 3 s.
  const local = await loadPower(footprint, signal, false)
  signal?.throwIfAborted()
  let block: { polygon: ReturnType<typeof pickBlock>['polygon'] | null; reason?: ReturnType<typeof text> }
  try { block = local.roadsUnknown ? { polygon: null, reason: local.roadReason ?? local.reason } : pickBlock(position, local.assets) }
  catch { block = { polygon: null, reason: text('道路ブロックの形状を処理できませんでした。', 'Could not process the road-block geometry.') } }
  if (!block.polygon && local.featuresUnknown && external) {
    const timed = AbortSignal.timeout(3000)
    const live = await loadPower(footprint, signal ? AbortSignal.any([signal, timed]) : timed, true).catch(() => null)
    signal?.throwIfAborted()
    if (live && !live.featuresUnknown && live.state !== 'unavailable') {
      try { block = pickBlock(position, live.assets) } catch { /* keep the earlier reason */ }
    } else if (live && (live.featureReason || live.reason)) block = { polygon: null, reason: live.featureReason ?? live.reason }
  }
  if (block.polygon) return {
    polygon: block.polygon,
    basis: text('OSMの道路・水路・鉄道で囲まれた仮の区画。地籍ではありません。', 'Provisional OSM road / waterway / railway block. Not cadastral.'),
    kind: 'block' as const,
  }
  const width = Math.sqrt(rectangleHa * 10000 * 1.25)
  return {
    polygon: rectangle(position, width, width / 1.25),
    basis: text(`住所の位置に置いた仮の矩形（${rectangleHa} haと仮定）。地籍・所有境界ではありません。`, `Provisional rectangle at the address (${rectangleHa} ha assumed). Not cadastral or ownership boundaries.`),
    kind: 'rectangle' as const, reason: block.reason,
  }
}
