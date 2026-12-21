import { area } from '@turf/turf'
import { collectEvidence, loadPlanning, registryCenter, REGISTRY_SOURCE_PROPERTY, searchAddress, waitFor } from '../data'
import { text, type Assumptions, type SavedSite, type Site } from '../types'
import { addressBoundary, bundledAddressLot } from './addressBoundary'
import { addressRegion, geocoderLocality } from './addressLots'
import type { BulkRow } from './bulkImport'
import { layoutLots } from './lotGroups'
import { normalizeLot, omittedAza, parseLotQuery } from './lotSearch'
import { searchTiles } from './lotTiles'
import { planningData, type PlanningResult } from './planningData'
import { evaluateSite } from './project'

const errors = {
  noLocality: text('地番に市区町村・大字を添えてください。', 'Include the municipality and locality with the lot number.'),
  offline: text('同梱範囲外です。所在地を確かめるか、外部データをオンにしてください。', 'Outside bundled coverage. Check the location or enable external data.'),
  address: text('所在地を特定できません。住所や字名を確かめてください。', 'Location not found. Check the address or locality.'),
  addressAmbiguous: text('所在地の候補が複数あります。住所を詳しく入力してください。', 'Multiple address matches. Enter a more specific address.'),
  lots: text('地番をすべて特定できません。地番と地図の収録範囲を確かめてください。', 'Not all lots could be located. Check the numbers and map coverage.'),
  lotsAmbiguous: text('同じ地番が複数あります。字まで入力してください。', 'More than one lot matches. Include the aza in the address.'),
  separate: text('離れた筆は別の行に分けてください。', 'Enter separated lots on separate lines.'),
  large: text('評価できる面積は100 haまでです。', 'Evaluation supports up to 100 ha.'),
  evaluation: text('所在地・地図データを取得できないか、評価が時間切れになりました。', 'Could not retrieve location or map data, or screening timed out.'),
}
class BulkScreenError extends Error {
  constructor(readonly kind: keyof typeof errors) { super(kind) }
}
export const bulkScreenError = (error: unknown) => errors[error instanceof BulkScreenError ? error.kind : 'evaluation']

export async function screenBulkRow(row: BulkRow, assumptions: Assumptions, rectangleHa: number, external: boolean, cancel: AbortSignal): Promise<SavedSite> {
  const input = [row.address, row.lot].filter(Boolean).join(' ')
  const query = parseLotQuery(input)
  if (!query.addressText) throw new BulkScreenError('noLocality')
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(65000)])
  const local = query.lots.length && await registryCenter(query.addressText, signal).catch(() => undefined)
  signal.throwIfAborted()
  const isLot = !!row.lot || !!local || !!query.lots.length && /(?:大字|字|ほか|外)/.test(input)
  const address = isLot ? query.addressText : row.address
  if (!local && !external) throw new BulkScreenError('offline')
  let match = local || undefined
  let locality = address
  if (!match) {
    const lookup = AbortSignal.any([signal, AbortSignal.timeout(9000)])
    let hits = await searchAddress(address, lookup)
    const fallback = isLot ? geocoderLocality(address) : address
    if (!hits.length && fallback !== address) hits = await searchAddress(fallback, lookup)
    if (!hits.length) throw new BulkScreenError('address')
    if (hits.length !== 1) throw new BulkScreenError('addressAmbiguous')
    const [hit] = hits
    match = { center: hit.geometry.coordinates, municipalityCode: hit.properties.addressCode }
    locality = hit.properties.title
  }
  const { center, municipalityCode } = match
  const name = row.name || input
  const region = addressRegion(locality)
  const siteBase = {
    id: `parcel-${crypto.randomUUID()}`, name: text(name, name), location: text(locality, locality), addressText: address,
    municipalityCode, ...(region && { municipality: text(region.prefix, region.prefix) }),
    powerAnswer: row.powerAnswer, poleNumbers: row.poleNumbers, importNotes: row.notes || undefined,
  }
  let site: Site
  const registrySite = (polygon: Site['polygon'], parts: NonNullable<Site['registryParts']>, lotText: string): Site => {
    const source = parts[0].properties[REGISTRY_SOURCE_PROPERTY]?.split('|')[0] || '登記所備付地図（法務省・amx-project）'
    return { ...siteBase, polygon, lotText, registryParts: parts, registryRetrievedAt: new Date().toISOString(),
      boundaryBasis: text(`${source}。測量した境界ではありません。`, 'Registry map (Ministry of Justice). These are not surveyed boundaries.') }
  }
  if (isLot) {
    if (!query.lots.length || query.unknown) throw new BulkScreenError('lots')
    const registry = await searchTiles(center, 1800, { ...query, municipalityCode }, signal, () => {})
    if (!registry.ok || registry.missing.length) throw new BulkScreenError('lots')
    if (registry.ambiguous.length || query.lots.some(number => registry.matches.filter(f => normalizeLot(f.properties.地番) === number).length !== 1)
      || registry.incomplete && registry.matches.some(f => omittedAza(f.properties, address))) throw new BulkScreenError('lotsAmbiguous')
    const lots = layoutLots(registry.matches)
    if (lots.kind === 'separate') throw new BulkScreenError('separate')
    site = registrySite(lots.shape, registry.matches, query.lotText)
  } else {
    const match = await bundledAddressLot(center, signal).catch(() => undefined)
    signal.throwIfAborted()
    if (match) {
      const { here } = match
      site = registrySite({ ...here, properties: {} }, [here], here.properties.地番)
    } else {
      const boundary = await addressBoundary(center, rectangleHa, external, signal)
      site = { ...siteBase, polygon: boundary.polygon, boundaryBasis: boundary.basis }
    }
  }
  if (area(site.polygon) > 1_000_000) throw new BulkScreenError('large')
  const [evidence, planning] = await Promise.all([
    collectEvidence(site.polygon, () => {}, signal, external, undefined, true),
    municipalityCode ? waitFor(loadPlanning(municipalityCode), signal).then(data => {
      if (!data) return { state: 'missing' } satisfies PlanningResult
      const result = planningData(site.polygon, data.file, data.available, !!assumptions.residenceSeparationM)
      return result.state === 'ready' ? { ...result, retrievedAt: data.retrievedAt } : result
    }, error => {
      if (signal.aborted) throw error
      return { state: 'failed' } satisfies PlanningResult
    }) : undefined,
  ])
  signal.throwIfAborted()
  site.utilityArea = evidence.power.region?.utilityArea
  return { site, assumptions, evaluation: evaluateSite(site, assumptions, { ...evidence, planning }), savedAt: new Date().toISOString() }
}
