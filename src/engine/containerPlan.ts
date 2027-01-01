import { text, type Assumptions, type Lang, type ModuleSpec, type TestFit } from '../types'

/** ISO 668 outside sizes of standard dry containers (m). A starting point: replace with the vendor sheet. */
export const CONTAINER_PRESETS = {
  '10ft': { lengthM: 2.99, widthM: 2.44, heightM: 2.59 },
  '20ft': { lengthM: 6.06, widthM: 2.44, heightM: 2.59 },
  '40ft': { lengthM: 12.19, widthM: 2.44, heightM: 2.59 },
} as const satisfies Record<string, Pick<ModuleSpec, 'lengthM' | 'widthM' | 'heightM'>>
export type ContainerPreset = keyof typeof CONTAINER_PRESETS

/** Provisional threshold, not a design rule: at or above this weight per module the foundation is likely a real piece of work (slab or piles), not blocks on gravel. */
export const HEAVY_MODULE_T = 30

export type ContainerPlan = {
  count: number
  itKw: number
  /** IT load × peak PUE. */
  receivingKw: number
  weightT?: number
  totalWeightT?: number
  /** Weight per module over its footprint (t/m²). */
  bearingTPerM2?: number
  heavy?: boolean
  /** Indicative yearly revenue: IT kW × rent per kW per month × 12, with every kW let. */
  revenueYenYear?: number
}

export function containerPlan(a: Assumptions, fit: Pick<TestFit, 'moduleCount'>): ContainerPlan {
  const module = a.modules.find(m => m.id === a.moduleId)
  const count = fit.moduleCount ?? 0
  const itKw = count * (module?.itKw ?? 0)
  const weightT = module?.weightT
  return {
    count, itKw, receivingKw: itKw * a.pue,
    ...(weightT ? {
      weightT, totalWeightT: weightT * count,
      bearingTPerM2: module ? weightT / (module.lengthM * module.widthM) : undefined,
      heavy: weightT >= HEAVY_MODULE_T,
    } : {}),
    ...(a.rentYenPerKwMonth ? { revenueYenYear: itKw * a.rentYenPerKwMonth * 12 } : {}),
  }
}

export const revenueBasis = text(
  '概算収益 = 合計IT kW × 単価（円/kW・月）× 12か月。全量が埋まる前提で、電気代・空室・値引きは入れていません。単価は入力値です。',
  'Indicative revenue = total IT kW × rent (JPY per kW per month) × 12. Assumes every kW is let; excludes power cost, vacancy and discounts. The rent is your input.')

export function heavyNote(plan: ContainerPlan, lang: Lang) {
  if (plan.weightT === undefined) return text('重量を入れると基礎の目安が出ます。', 'Enter the weight to see a foundation flag.')[lang]
  return plan.heavy
    ? text(`基礎が大掛かりになりそう（1台 ${plan.weightT} t、仮しきい値 ${HEAVY_MODULE_T} t 以上）。地盤と基礎は設計者に確認。`, `Foundation likely substantial (${plan.weightT} t per module; provisional threshold ${HEAVY_MODULE_T} t). Confirm ground and foundation with a designer.`)[lang]
    : text(`1台 ${plan.weightT} t（仮しきい値 ${HEAVY_MODULE_T} t 未満）。地盤と基礎は設計者に確認。`, `${plan.weightT} t per module (below the provisional ${HEAVY_MODULE_T} t). Confirm ground and foundation with a designer.`)[lang]
}
