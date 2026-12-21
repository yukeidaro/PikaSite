import { area, bbox, centroid, featureCollection, intersect, pointOnFeature } from '@turf/turf'
import { DEFAULTS, SCREENING } from '../config'
import { collectEvidence, GSI_POWER_SOURCE, HAZARD_KEYS, loadRegistryLots } from '../data'
import type { Text } from '../types'
import { type Candidate } from './corridor'
import { currentUseAssets, liquefactionData, type CorridorResult } from './corridorData'
import { currentUseDetails, matchRegistry, roadAccess } from './corridorLand'
import { type CorridorCity } from './corridorOptions'
import { PROPOSAL, proposalRank, type HazardFact } from './corridorRank'
import { evaluate } from './evaluate'
import { stableArea } from './features'
import { fetchFrontage } from './gsiTransmission'
import { receivingVoltages } from './layout'
import { boundsOverlap } from './lots'
import { planningData } from './planningData'
import { nearestResidentialFeature } from './residenceSeparation'

const homeTags = new Set(['residential', 'apartments', 'house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'dormitory'])
const pad = ([w, s, e, n]: number[], metres: number) => [w - metres / 88000, s - metres / 110000, e + metres / 88000, n + metres / 110000]

type Hazard = HazardFact & { id: string; label?: Text; value?: Text; retrievedAt: string; source: string; pl?: number }
export type Proposal = Awaited<ReturnType<typeof evaluateProposal>>
export type ProposalEvidence = Pick<CorridorResult, 'current' | 'planning'>
export type ProposalContext = [ProposalEvidence, CorridorCity, number, boolean]
export const proposalModuleUrl = import.meta.url

// Use the same lazy module as the worker entry so the evaluation engine is not bundled twice.
if (typeof window === 'undefined' && typeof self !== 'undefined') {
  let context: ProposalContext
  self.onmessage = async ({ data }: MessageEvent<{ context: ProposalContext } | { candidate: Candidate }>) => {
    if ('context' in data) { context = data.context; return }
    try {
      const value = await evaluateProposal(data.candidate, ...context, AbortSignal.timeout(90000))
      self.postMessage({ value })
    } catch (error) {
      self.postMessage({ error: String(error) })
    }
  }
}

export async function evaluateProposal(candidate: Candidate, scan: ProposalEvidence, city: CorridorCity, minimum: number, external: boolean, signal: AbortSignal) {
  const errors: string[] = []
  const missing = (label: string, error: unknown) => {
    signal.throwIfAborted()
    console.warn('Corridor evidence:', label, error)
    errors.push(`${label}: ${String(error)}`)
    return null
  }
  const partial = <T>(request: Promise<T>, label: string) => request.catch((error: unknown) => missing(label, error))
  const measure = <T>(label: string, task: () => T) => {
    try { return task() }
    catch (error) { return missing(label, error) }
  }
  const cleaned = measure('outline', () => stableArea(candidate.polygon))
  const original = cleaned?.geometry.type === 'Polygon' ? { ...cleaned, geometry: cleaned.geometry } : candidate.polygon
  const initialBounds = bbox(original)
  const [lots, mapped, liquid] = await Promise.all([
    partial(loadRegistryLots(initialBounds, signal), 'registry'),
    partial(currentUseAssets(scan.current, pad(initialBounds, 1000), signal), 'OSM'),
    partial(liquefactionData(city), 'PL'),
  ])
  signal.throwIfAborted()
  const registry = measure('registry overlay', () => matchRegistry(original, lots, !candidate.openLand)) ?? matchRegistry(original, null)
  const site = registry.snap ?? original
  const bounds = bbox(site)
  const local = mapped?.filter(f => boundsOverlap(pad(bounds, 225), f.bbox!)) ?? null
  const { land, existing } = measure('current-use overlay', () => currentUseDetails(site, local)) ?? currentUseDetails(site, null)
  const homeM = mapped && nearestResidentialFeature(site, mapped.filter(f => typeof f.properties.building === 'string' && homeTags.has(f.properties.building)))
  const road = local && roadAccess(site, local)
  const frontage = external && road?.widthM == null && await partial(
    fetchFrontage({ id: 'corridor', polygon: site, name: { ja: '', en: '' }, location: { ja: '', en: '' } },
      GSI_POWER_SOURCE.tiles[0], AbortSignal.any([signal, AbortSignal.timeout(5000)])), 'GSI road')
  const planning = planningData(site, scan.planning, undefined, true)
  const evaluated = await collectEvidence(site, () => {}, signal, false, undefined, true)
  signal.throwIfAborted()
  const { power } = evaluated
  const base = power.assets.features.filter(f => !f.properties.building && !f.properties.highway && !f.properties.railway)
  const localId = new Set(local?.map(f => f.id))
  const roads = [...(local ?? []), ...power.assets.features.filter(f => f.properties.highway && !localId.has(f.id ?? f.properties.id as string))]
  const evidence = { ...evaluated, planning, power: { ...power, assets: featureCollection([...base, ...roads]),
    featuresUnknown: !existing, roadsUnknown: !roads.some(f => !!f.properties.highway) } }
  const assumptions = { ...DEFAULTS, facilityType: 'small' as const, minAreaHa: minimum / 10000, residenceSeparationM: PROPOSAL.homesM }
  const reference = pointOnFeature(site).geometry.coordinates
  const result = evaluate(site, assumptions, evidence, undefined, undefined,
    { receivingKw: PROPOSAL.receivingKw, reference, existing })
  const indicative = receivingVoltages(PROPOSAL.receivingKw, power.region?.utilityArea)
  const supply = result.nearestSupply
  const route = result.gridEstimate
  const voltageMatches = supply?.voltage != null ? !supply.outsideGuide : null
  const hazardMetrics = result.categories.find(category => category.id === 'hazards')?.metrics ?? []
  const hazards: (Hazard | null)[] = HAZARD_KEYS.map(id => {
    const metric = hazardMetrics.find(metric => metric.id === id)
    if (!metric) return null
    return { id, known: metric.knownFraction ?? 0, affected: metric.affectedFraction ?? 0,
      severe: metric.knownVerdict === 'fail', label: metric.label, value: metric.surveyValue ?? metric.value,
      retrievedAt: metric.retrievedAt, source: metric.sourceUrl }
  })
  const total = area(site)
  hazards.push(liquid && measure('PL overlay', () => {
    let checked = 0, affected = 0, maxPL = -1
    for (const feature of liquid.features) {
      if (!boundsOverlap(bounds, feature.bbox!) || (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon')) continue
      const overlap = intersect(featureCollection([site, { ...feature, geometry: feature.geometry }]))
      const pl = feature.properties.pl
      if (!overlap || typeof pl !== 'number') continue
      const m2 = area(overlap)
      if (m2 <= 1) continue
      checked += m2
      if (pl > 5) affected += m2
      maxPL = Math.max(maxPL, pl)
    }
    return { id: 'liquefaction', known: Math.min(1, checked / total), affected: Math.min(1, affected / total),
      severe: maxPL > 15, retrievedAt: liquid.retrievedAt, source: liquid.source, ...(maxPL >= 0 && { pl: maxPL }) }
  }))
  const terrainKnown = evaluated.terrain.requested > 0 && evaluated.terrain.count >= evaluated.terrain.requested / 2
  const rank = proposalRank(candidate, { ...land, hazards, voltageMatches, routeKm: route?.roadKm ?? null, homesM: homeM,
    roadM: road?.distanceM ?? null, roadWidthM: road?.widthM ?? null,
    registryMatched: candidate.openLand ? registry.areaM2 !== null : registry.snap !== null, terrainKnown })
  const cautions = result.knockouts.map(({ code }) => code).filter(code => code !== undefined)
  const caution = rank.adverse || Number(cautions.includes('flood') || cautions.includes('landslide') || cautions.includes('residential')
    || hazards.some(h => !!h && h.affected >= SCREENING.materialHazardFraction))
  return { id: candidate.id, site, mappedAreaM2: total, center: centroid(site).geometry.coordinates, land, registry, homeM,
    residentialZoneM: planning.state === 'ready' ? planning.residentialZoneM ?? null : null,
    road, frontage: frontage || null, hazards, power: { indicative, voltageMatches, assetId: supply?.id ?? null, voltage: supply?.voltage ?? null, straightKm: supply?.km ?? null,
      roadKm: route?.roadKm ?? null, road: route?.road ?? null, retrievedAt: power.retrievedAt },
    terrainKnown, rank: { ...rank, adverse: caution }, evaluation: { score: result.score, verdict: result.verdict,
      completeness: result.completeness, categories: result.categories.map(({ id, score, weight, verdict }) => ({ id, score, weight, verdict })), cautions },
    errors }
}
