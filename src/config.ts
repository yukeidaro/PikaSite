import type { Assumptions, CategoryKey, Text } from './types'
import { text } from './types'

export const MAX_BULK_BYTES = 1_000_000

export const FACILITY_LABELS = {
  campus: text('建物キャンパス', 'Building campus'),
  small: text('小規模建物（1–5MW級）', 'Small building (1–5 MW class)'),
  container: text('コンテナ / モジュール', 'Container / modular'),
}

export const WEIGHTS: Record<CategoryKey, number> = { power: 35, hazards: 25, site: 15, regulation: 10, surroundings: 10, connectivity: 5 }
export const PRIORITIES = { standard: text('標準','Standard'), power: text('電力重視','Power-first'), hazards: text('災害重視','Hazard-first') }
export const priorityLabel = text('評価の重み','Scoring priorities')
export function scoringWeights(priority: Assumptions['scoringPriority'], base = WEIGHTS): Record<CategoryKey, number> {
  if (priority === 'power') return { ...base, power: base.power + 10, hazards: base.hazards - 5, site: base.site - 5 }
  if (priority === 'hazards') return { ...base, hazards: base.hazards + 10, power: base.power - 5, site: base.site - 5 }
  return base
}
export const WORST_METRIC_CAP = {
  categories: ['hazards', 'power', 'site'] satisfies CategoryKey[],
  failedFraction: .2,
}
export const SCORE_CAP_EXPLANATION = text(
  `災害・電力・敷地は物理的に決定的な懸念項目のみ配点の${WORST_METRIC_CAP.failedFraction * 100}%を上限とします。要確認・不明による分野上限はありません。不明は平均内で中立0.5、安全の根拠ではありません。空き容量・受電時期は採点対象外で、電力アクセスの配点は距離・電圧帯・設備数で比較します。`,
  `Only physically decisive failed metrics cap hazards, power or site at ${WORST_METRIC_CAP.failedFraction * 100}% of the category weight. Review / unknown metrics do not impose a cap. Unknown scores neutral .5, not evidence of safety. Grid capacity / timing are outside the points; power-access points compare distance, voltage-band suitability and asset counts.`,
)
export const SCREENING = {
  zoningMinClipM2: 1,
  residentialKnownMajority: .5,
  zoningSufficientKnownFraction: .8,
  materialHazardFraction: .02,
  materialInundationDepthM: .5,
  criticalHazardUnknownFraction: .02,
  severeDepthM: 3,
  severeFraction: .5,
  terrainCautionSlope: 5,
  terrainFailSlope: 15,
  terrainCautionReliefM: 5,
  terrainFailReliefM: 15,
  // Grading scale (provisional, to be agreed with practitioners; not statutory): largest cut or fill height of a flat pad,
  // and the share of the parcel at or above terrainFailSlope.
  earthworkMinorM: 1,
  earthworkLargeM: 5,
  earthworkSteepShare: .1,
  evaluationBudgetMs: 7500,
  hallMinFootprintM2: 400,
  hallCoreM2PerFloor: 80,
  adminMinFootprintM2: 100,
}
export const ZONING_POLICY = text(
  `住居専用系が既知用途地域の${SCREENING.residentialKnownMajority * 100}%超、かつ既知区域が敷地の${SCREENING.zoningSufficientKnownFraction * 100}%以上の場合のみ一次足切り。それ以外の正の重複は要確認。自治体に過半用途地域ルール（建築基準法第91条）の適用と現行指定・DC用途分類を確認してください。法的禁止の確定ではありません。`,
  `Screening rejection only when exclusive residential exceeds ${SCREENING.residentialKnownMajority * 100}% of known zoning and known coverage is ≥${SCREENING.zoningSufficientKnownFraction * 100}% of the parcel. Other positive overlaps require Caution: confirm majority-zone rule with the municipality (Building Standards Act Article 91), current designation and DC use classification. Not a confirmed legal prohibition.`,
)
export const FACILITY_MIN_HA = { campus: .5, small: .1, container: .05 }
export const DEFAULTS: Assumptions = {
  facilityType: 'campus', moduleId: 'generic-40', coolingType: 'water',
  modules: [
    { id: 'generic-40', name: text('汎用40ftコンテナ（メーカー仕様に置換）', 'GENERIC 40 ft container — replace with manufacturer specifications'), lengthM: 12.2, widthM: 2.5, itKw: 250, clearanceM: 3, cooling: 'air' },
    { id: 'generic-wide', name: text('汎用幅広モジュール（メーカー仕様に置換）', 'GENERIC wide module — replace with manufacturer specifications'), lengthM: 12, widthM: 4, itKw: 500, clearanceM: 3, cooling: 'water' },
    { id: 'generic-small', name: text('汎用小型モジュール（メーカー仕様に置換）', 'GENERIC compact module — replace with manufacturer specifications'), lengthM: 6, widthM: 3, itKw: 100, clearanceM: 2, cooling: 'air' },
  ],
  batteryBuildingM: 3, batteryBoundaryM: 3, fuelBuildingM: 3, fuelBoundaryM: 3,
  minAreaHa: .5, maxPowerKm: 10, faultRadiusKm: 1, coverage: 60, setbackM: 10, floors: 2, floorHeightM: 7,
  substationHeightM: 6, generatorHeightM: 4, coolingHeightM: 5, adminHeightM: 4, roadSurfaceM: .15,
  whiteSpace: 55, rackAreaM2: 2.5, rackKw: 10, pue: 1.3, powerFactor: .95,
  generatorMw: 3, transformerMva: 60, routeFactor: 1.3, roadWidthM: 8, hallShare: 55,
  generatorAreaM2: 100, transformerAreaM2: 180, switchgearM2PerMw: 12, coolingM2PerMw: 45,
  targetMw: 30, targetStated:false, supplyDate: '', phasing: '',
}
export type NumericAssumption = { [K in keyof Assumptions]-?: Assumptions[K] extends number ? K : never }[keyof Assumptions]
export const ASSUMPTION_FIELDS: { key: NumericAssumption; label: Text; unit: string; min: number; max: number; step: number; basis: Text }[] = [
  ...(['batteryBuildingM', 'batteryBoundaryM', 'fuelBuildingM', 'fuelBoundaryM'] as const).map(key => ({
    key, label: text(`${key.startsWith('battery') ? '蓄電池' : '燃料タンク'}：${key.includes('Building') ? '建物' : '敷地境界'}からの離隔`, `${key.startsWith('battery') ? 'Battery' : 'Fuel tank'} separation from ${key.includes('Building') ? 'buildings' : 'site boundary'}`),
    unit: 'm', min: 0, max: 50, step: .5, basis: text('仮定 — 消防協議で確認。法定値・許可ではありません。', 'Assumption — confirm in fire department consultation. Not a statutory value or approval.'),
  })),
  { key: 'rackKw', label: text('ラック電力', 'Rack power'), unit: 'kW', min: 1, max: 100, step: 1, basis: text('設計仮定。一般10 / AI 30・60kW。', 'Design scenario: conventional 10 / AI 30 or 60kW.') },
  { key: 'floors', label: text('データホール階数', 'Data hall floors'), unit: '', min: 1, max: 6, step: 1, basis: text('設計仮定。床面積＝棟面積×階数。', 'Design assumption; hall floor area = footprint × floors.') },
  { key: 'pue', label: text('ピーク負荷設計PUE', 'Peak sizing PUE'), unit: '', min: 1, max: 2.5, step: .05, basis: text('受電・冷却設計のピーク総負荷÷IT負荷の仮定。年間平均効率ではありません。', 'Assumed peak total / IT load for receiving and cooling sizing, not annual average efficiency.') },
  { key: 'coverage', label: text('建蔽率（不明時）', 'Coverage (if zoning unknown)'), unit: '%', min: 10, max: 90, step: 1, basis: text('仮定60%。公的用途地域値があれば優先。', 'Assumed 60%; official zoning coverage takes precedence where available.') },
  { key: 'setbackM', label: text('境界セットバック', 'Boundary setback'), unit: 'm', min: 0, max: 50, step: 1, basis: text('設計仮定。境界を内側へ10mオフセット。', 'Design assumption; inward boundary offset, default 10m.') },
  { key: 'faultRadiusKm', label: text('活断層の確認距離', 'Active fault search distance'), unit: 'km', min: 0, max: 2, step: .1, basis: text('敷地境界からの距離。0は敷地内のみ。一次確認の範囲で、法定の離隔ではありません。', 'Distance from the parcel boundary. Zero checks the parcel only. Screening radius, not a statutory setback.') },
  { key: 'whiteSpace', label: text('ホワイトスペース率', 'White-space ratio'), unit: '%', min: 10, max: 90, step: 1, basis: text('設計仮定。データホール床面積の55%。', 'Design assumption; 55% of hall floor area.') },
  { key: 'rackAreaM2', label: text('ラック当たり面積', 'Area per rack'), unit: 'm²', min: 1, max: 10, step: .1, basis: text('設計仮定。通路を含め2.5m²/ラック。', 'Design assumption; 2.5m²/rack including aisles.') },
  { key: 'powerFactor', label: text('力率', 'Power factor'), unit: '', min: .5, max: 1, step: .01, basis: text('設計仮定。受電MVA＝IT×PUE÷力率。', 'Design assumption; receiving MVA = IT × PUE ÷ power factor.') },
  { key: 'generatorMw', label: text('発電機1台の容量', 'Generator unit rating'), unit: 'MW', min: .5, max: 10, step: .5, basis: text('仮定した定常負荷の台数：ceil(IT×PUE÷単機容量)+1。燃料・UPS・過渡性能・消防法許認可は未確認。', 'Steady-load component count: ceil(IT × PUE ÷ unit rating) + 1. Fuel, UPS, transients and hazardous-material approvals unresolved.') },
  { key: 'transformerMva', label: text('変圧器1台の容量', 'Transformer unit rating'), unit: 'MVA', min: 5, max: 150, step: 5, basis: text('設計仮定。ceil(受電MVA÷単機容量)+1。', 'Design assumption; ceil(receiving MVA ÷ unit rating) + 1 (N+1).') },
  { key: 'routeFactor', label: text('海底モードの陸上区間係数', 'Onshore factor in seabed mode'), unit: '×', min: 1, max: 3, step: .1, basis: text('海底モードで陸揚点からの直線距離に乗じる仮定。', 'Multiplier for straight-line distance from the landing point in seabed mode.') },
  { key: 'minAreaHa', label: text('最小敷地面積', 'Minimum site area'), unit: 'ha', min: .05, max: 20, step: .05, basis: text('一次ふるい分け仮定。キャンパス0.5 / 小規模0.1 / コンテナ0.05ha。', 'Screening assumption: campus 0.5 / small 0.1 / container 0.05ha.') },
  { key: 'maxPowerKm', label: text('電力アクセス上限', 'Maximum grid distance'), unit: 'km', min: 1, max: 30, step: 1, basis: text('特別高圧は交流7kV超。受電需要に適した電圧帯を確認。OSM未収録は不存在の証明ではありません。', 'Special high voltage is AC >7kV. Check the receiving-demand voltage band; missing OSM records do not prove absence.') },
  { key: 'floorHeightM', label: text('階高', 'Floor-to-floor height'), unit: 'm', min: 4, max: 10, step: .5, basis: text('3D表示用の設計仮定。既定7m。', '3D massing assumption; default 7m per floor.') },
  { key: 'roadWidthM', label: text('構内道路幅', 'Internal road width'), unit: 'm', min: 4, max: 16, step: 1, basis: text('矩形モジュール間の道路。既定8m。', 'Design assumption; default 8m between module rows.') },
  { key: 'hallShare', label: text('ホール用モジュール比率', 'Hall module allocation'), unit: '%', min: 20, max: 65, step: 1, basis: text('12枠の等面積配置では55%、設備・管理用に最低4枠。小規模の5枠配置ではホール側の長さ比率。管理棟は最低100m²。探索限界であり物理上限ではありません。', '55% of the 12-slot grid, with ≥4 service/admin slots. In the compact five-module fallback this is the hall-side length share; admin ≥100m². Concept search limits, not physical limits.') },
  { key: 'targetMw', label: text('目標IT容量', 'Target IT capacity'), unit: 'MW', min: .1, max: 500, step: .001, basis: text('同じ形状を拡縮し、固定セットバック・道路・設備・法規制を含む順算で目標を満たす敷地を探索。', 'Search scaled versions of this shape; verify target by forward packing with fixed setbacks, roads, plant and regulatory limits.') },
  { key: 'generatorAreaM2', label: text('発電機1台の必要面積', 'Generator area per unit'), unit: 'm²', min: 50, max: 1000, step: 10, basis: text('仮定100m²/台（保守・離隔・アクセス含む）。機器仕様ではなく配置容量の上限条件。', 'Assumed 100m²/unit including maintenance, clearances and access; an accommodation cap, not vendor data.') },
  { key: 'transformerAreaM2', label: text('変圧器1台の必要面積', 'Transformer area per unit'), unit: 'm²', min: 50, max: 2000, step: 10, basis: text('仮定180m²/台（保守・防火離隔・アクセス含む）。メーカー設計要確認。', 'Assumed 180m²/unit including maintenance, fire clearances and access. Vendor design required.') },
  { key: 'switchgearM2PerMw', label: text('開閉設備面積 / 受電MW', 'Switchgear area / receiving MW'), unit: 'm²/MW', min: 5, max: 100, step: 1, basis: text('仮定12m²/ピーク受電MW。変圧器と同じ受電ヤード内に確保。', 'Assumed 12m²/peak receiving MW, reserved in the substation yard alongside transformers.') },
  { key: 'coolingM2PerMw', label: text('排熱設備面積 / 受電MW', 'Heat rejection area / receiving MW'), unit: 'm²/MW', min: 10, max: 300, step: 5, basis: text('仮定45m²/ピーク受電MW（離隔・アクセス含む）。冷却予備容量・単機停止時の排熱性能は未検証。気象・方式・機器は未確定。', 'Assumed 45m²/peak receiving MW including access and clearances. Cooling redundancy / unit-out heat rejection is not verified. Climate, technology and equipment remain unverified.') },
  { key: 'substationHeightM', label: text('受電ヤードの概念高さ', 'Substation concept height'), unit: 'm', min: 1, max: 20, step: .5, basis: text('3D表示用の仮定6m。実機・既存設備の高さではありません。', '3D assumption: 6m. Not a vendor or existing-asset dimension.') },
  { key: 'generatorHeightM', label: text('発電機ヤードの概念高さ', 'Generator concept height'), unit: 'm', min: 1, max: 20, step: .5, basis: text('3D表示用の仮定4m。実機寸法や配置台数の検証ではありません。', '3D assumption: 4m. Not a verified unit dimension or yard fit.') },
  { key: 'coolingHeightM', label: text('冷却ヤードの概念高さ', 'Cooling concept height'), unit: 'm', min: 1, max: 20, step: .5, basis: text('3D表示用の仮定5m。メーカー設計値ではありません。', '3D assumption: 5m. Not a vendor-engineered dimension.') },
  { key: 'adminHeightM', label: text('管理棟の概念高さ', 'Admin concept height'), unit: 'm', min: 2, max: 20, step: .5, basis: text('3D表示用の仮定4m。構造設計は未実施。', '3D assumption: 4m. Structural design is not performed.') },
  { key: 'roadSurfaceM', label: text('道路の表示厚さ', 'Road display thickness'), unit: 'm', min: .05, max: 1, step: .05, basis: text('3D視認用の仮定0.15m。舗装設計や地盤標高ではありません。', '3D display assumption: 0.15m. Not pavement engineering or ground elevation.') },
]
export const HAZARD_CATALOG = 'https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html'
export const GSI_DEM_DOC = 'https://cyberjapandata.gsi.go.jp/development/demtile.html'
export const ZONING_CATALOG = 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A29-v2_1.html'
