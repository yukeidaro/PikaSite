import { centroid, distance, pointOnFeature } from '@turf/turf'
import { bundledPowerAssets, bundledPowerRegions } from '../data'
import { text, type SavedSite } from '../types'
import { isExistingDc } from './evaluate'
import { assetLabel } from './powerLabels'

const metros = [
  { label: text('東京圏', 'Greater Tokyo'), regions: ['inzai', 'tama'] },
  { label: text('名古屋圏', 'Greater Nagoya'), regions: ['nagoya'] },
  { label: text('大阪圏', 'Greater Osaka'), regions: ['osaka'] },
  { label: text('石狩周辺', 'Ishikari area'), regions: ['ishikari'] },
  { label: text('北九州周辺', 'Kitakyushu area'), regions: ['kitakyushu'] },
  { label: text('静岡周辺', 'Shizuoka area'), regions: ['shizuoka'] },
]
export const dcDistanceTitle = text('既存DCまでの直線距離（参考）', 'Straight-line distance to existing DCs (reference)')

export async function dcDestinations(candidate: SavedSite, today: string) {
  const { regions } = await bundledPowerRegions()
  const origin = centroid(candidate.site.polygon)
  const entries = regions.filter(region => region.counts.dataCenters > 0)
  const results = await Promise.allSettled(entries.map(async region => {
    const assets = await bundledPowerAssets(region.file)
    return assets.features.filter(asset => isExistingDc(asset, today)).map(asset => {
      const { name, 'name:en': nameEn } = asset.properties
      const id = String(asset.id ?? asset.properties.id ?? '')
      const fallback = assetLabel({ id, name }, 'dc')
      return {
        id, region: region.id, label: text(fallback.ja, typeof nameEn === 'string' && nameEn.trim() ? nameEn : fallback.en),
        km: distance(origin, pointOnFeature(asset)), retrievedAt: region.retrievedAt,
      }
    })
  }))
  const all = results.flatMap(result => result.status === 'fulfilled' ? result.value : []).sort((a, b) => a.km - b.km)
  const nearest = new Map<string, typeof all[number]>()
  for (const dc of all) {
    if (!nearest.has(dc.id)) nearest.set(dc.id, dc)
    if (nearest.size === 3) break
  }
  return {
    incomplete: results.some(result => result.status === 'rejected'),
    nearest: [...nearest.values()],
    metros: metros.map(({ label, regions }) => ({ label, nearest: all.find(dc => regions.includes(dc.region)) })),
  }
}
