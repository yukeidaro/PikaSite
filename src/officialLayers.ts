import { HAZARD_CATALOG } from './config'
import { deviceKey } from './backend/cloudStore'
import { UI } from './i18n'
import { text } from './types'

export const overlayGroups = {
  terrain: { label: text('地形', 'Terrain'), legend: 'https://maps.gsi.go.jp/development/ichiran.html' },
  hazards: { label: text('災害', 'Hazards'), legend: HAZARD_CATALOG },
}
const terrain = 'https://cyberjapandata.gsi.go.jp/xyz/'
const hazards = 'https://disaportaldata.gsi.go.jp/raster/'
const tile = '/{z}/{x}/{y}.png'

export const faultCatalog = 'https://maps.gsi.go.jp/development/ichiran.html#afm'
export const faultLegend = 'https://www.gsi.go.jp/common/000084060.pdf'
export const activeFaultLayer = {
  id: 'afm', group: 'hazards', url: terrain+'afm'+tile, minzoom: 11, maxzoom: 16,
  label: UI.activeFault, description: text('地図に収録された活断層を表示します。未収録の地域もあります。', 'Shows published active fault charts, which do not cover every area.'),
  legend: faultLegend,
} as const

export const officialLayers = [
  { id: 'hillshade', group: 'terrain', url: terrain+'hillshademap'+tile, minzoom: 2, maxzoom: 16,
    label: text('陰影起伏図', 'Hillshade'), description: text('山や谷の起伏を陰影で示します。', 'Shading shows ridges and valleys.') },
  { id: 'gsiSlope', group: 'terrain', url: terrain+'slopemap'+tile, minzoom: 3, maxzoom: 15,
    label: text('傾斜量図', 'Slope gradient'), description: text('地面の傾きの大きさを示します。', 'Shows how steep the ground is.') },
  { id: 'landCondition', group: 'terrain', url: terrain+'lcm25k_2012'+tile, minzoom: 10, maxzoom: 16,
    label: text('土地条件図', 'Land condition map'), description: text('台地や低地などの地形を示します（一部の地域のみ）。', 'Shows landforms such as terraces and lowlands in selected areas.') },
  { id: 'floodLandform', group: 'terrain', url: terrain+'lcmfc2'+tile, minzoom: 11, maxzoom: 16,
    label: text('治水地形分類図', 'Flood control landform map'), description: text('昔の川筋など、川沿いの地形を示します（一部の地域のみ）。', 'Shows river landforms such as former channels in selected areas.') },
  // Conservative display cap for the nationwide mesh.
  { id: 'liquefaction', group: 'hazards', url: hazards+'08_03_ekijoka_zenkoku'+tile, minzoom: 2, maxzoom: 12,
    label: text('液状化の発生傾向図（全国）', 'Liquefaction tendency (nationwide)'), description: text('地形から見た液状化の起こりやすさを示します。', 'Shows relative liquefaction tendency by landform.') },
  { id: 'inlandFlood', group: 'hazards', url: hazards+'02_naisui_data'+tile, minzoom: 2, maxzoom: 17,
    label: text('内水（雨水出水）浸水想定区域', 'Inland flooding from rainwater'), description: text('雨水を排水しきれず浸水が想定される区域を示します（一部の地域のみ）。', 'Shows mapped areas where rainwater can exceed drainage capacity. Coverage is limited.') },
  activeFaultLayer,
] as const
export type OverlayId = typeof officialLayers[number]['id']
export function loadOverlaySelection(): OverlayId[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(deviceKey('pika-official-layers')) ?? '[]')
    return officialLayers.filter(layer => Array.isArray(saved) && saved.includes(layer.id)).map(layer => layer.id)
  } catch {
    return []
  }
}
