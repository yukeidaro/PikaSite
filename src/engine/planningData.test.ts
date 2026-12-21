import { bboxPolygon } from '@turf/turf'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { planningData, planningValue, type PlanningFile } from './planningData'

const site = bboxPolygon([140, 35, 140.002, 35.002])
function feature(w: number, e: number, properties: PlanningFile['features'][number]['properties']) {
  return { ...bboxPolygon([w, 34.99, e, 35.01]), properties }
}
const zone = { t: 'youto', YoutoName: '第１種住居地域', BCR: '60', FAR: '200', YoutoCode: 5 } as const
const planning = feature(139.99, 140.01, { t: 'tokei', TokeiType: '都市計画区域' })
function measure(...features: PlanningFile['features']) {
  const r = planningData(site, { type: 'FeatureCollection', features })
  if (r.state !== 'ready') throw Error(r.state)
  return r
}
it('measures full coverage and preserves the original designation and limits', () => {
  const r = measure(feature(139.99, 140.01, zone))
  expect(r.layers.youto.values[0]).toMatchObject({ properties: zone, share: 1 })
  expect(planningValue(r, 'zone', 'ja')).toContain('第1種住居地域（敷地の100%）')
})
it('measures both sides of a split and dissolves same-value seams', () => {
  const left = feature(139.99, 140.001, zone)
  const right = feature(140.001, 140.01, { ...zone, YoutoName: '商業地域' })
  const r = measure(left, right)
  expect(r.layers.youto.values.map(v => v.share)).toEqual([expect.closeTo(.5), expect.closeTo(.5)])
  expect(r.layers.youto.metres).toBe(0)
  expect(measure(left, { ...right, properties: zone }).layers.youto.metres).toBeUndefined()
})
it('measures a nearby boundary from the parcel edge', () => {
  const d = measure(feature(139.99, 140.0022, zone)).layers.youto.metres!
  expect(d).toBeGreaterThan(15)
  expect(d).toBeLessThan(25)
})
it('can measure a residential zone outside the parcel without turning it into zoning overlap', () => {
  const features = [feature(140.004, 140.006, { ...zone, YoutoCode: 8 }), feature(140.003, 140.004, { ...zone, YoutoCode: 10 })]
  const r = planningData(site, { type: 'FeatureCollection', features }, undefined, true)
  expect(r).toMatchObject({ state: 'ready', residentialZoneM: expect.closeTo(182, -1), zones: { features: [] } })
})
it('distinguishes a planning area without zoning, an outside parcel and unavailable data', () => {
  expect(planningValue(measure(planning), 'zone', 'ja')).toContain('用途地域の収録なし')
  expect(planningValue(measure(planning), 'classification', 'ja')).toContain('区域区分の収録なし')
  expect(planningValue(measure(feature(141, 142, planning.properties)), 'classification', 'ja')).toContain('都市計画区域外')
  expect(planningData(site, null)).toEqual({ state: 'missing' })
  expect(planningData(site, undefined)).toEqual({ state: 'failed' })
})
it('ships an index of over 1,300 municipalities', () => {
  const index = JSON.parse(readFileSync('public/data/planning/index.json', 'utf8'))
  expect(Object.keys(index.municipalities).length).toBeGreaterThan(1300)
})

it('keeps a missing classification layer distinct from an outside planning area', () => {
  const r = measure(feature(139.99, 140.01, zone))
  expect(planningValue(r, 'classification', 'ja')).toContain('都市計画区域の収録なし')
  expect(planningValue(r, 'classification', 'ja')).not.toContain('都市計画区域外')
})
