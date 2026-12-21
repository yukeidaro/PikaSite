import { useEffect, useMemo, useState } from 'react'
import type { FaultCheck } from '../engine/activeFaults'
import { UI } from '../i18n'
import { faultCatalog } from '../officialLayers'
import { text, type Metric, type Site } from '../types'

export function useFaultEvaluation(parcel: Site['polygon'] | undefined, radiusKm: number, external: boolean, retry: number) {
  const [checked, setChecked] = useState<{ parcel: Site['polygon']; radiusKm: number; retry: number; result: FaultCheck }>()
  useEffect(() => {
    if (!parcel || !external) return
    const controller = new AbortController()
    void import('../engine/activeFaults').then(({ checkActiveFaults }) => checkActiveFaults(parcel, radiusKm, controller.signal))
      .then(result => { if (!controller.signal.aborted) setChecked({ parcel, radiusKm, retry, result }) })
      .catch(() => { if (!controller.signal.aborted) setChecked({ parcel, radiusKm, retry, result: { state: 'failed' } }) })
    return () => controller.abort()
  }, [parcel, radiusKm, retry, external])
  const result = external && checked?.parcel === parcel && checked?.radiusKm === radiusKm && checked.retry === retry ? checked.result : undefined
  const pending = !!parcel && external && !result
  const state = result?.state
  const radius = radiusKm ? `${radiusKm} km` : ''
  const hasEvidence = state === 'inside' || state === 'nearby' || state === 'not-detected'
  const metric = useMemo<Metric>(() => ({
    id: 'activeFault', label: UI.activeFault, verdict: hasEvidence ? 'caution' : 'unknown',
    value: pending ? UI.loadingView
      : state === 'inside' ? text('敷地内に活断層の表示あり', 'Mapped fault symbol inside parcel')
      : state === 'nearby' ? text(`敷地境界から ${radius} 以内に活断層の表示あり`, `Mapped fault symbol within ${radius} of parcel`)
      : state === 'not-detected' ? text(`赤色の活断層記号は検出されず（${radius || '敷地内'}・要確認）`, `No red fault symbol detected (${radius || 'parcel only'}; verify)`)
      : state === 'failed' ? text('未取得 — 確認', 'Data unavailable — verify')
      : UI.faultUncovered,
    detail: external
      ? text('図の赤色記号の自動判読（概算）。黒・緑の記号は未判定です。断層がないことの証明ではありません。原図を確認してください。',
        'Approximate detection of red symbols only. Black and green symbols are not assessed. This does not establish absence; check the official map.')
      : text('外部サービスをオンにすると国土地理院の活断層図を照合できます。', 'Enable external services to check the GSI Active Fault Map.'),
    formula: text(`確認範囲の設定：${radius || '敷地内のみ'}。図郭を確認し、z16の赤色画素と敷地の最短距離を比較。`,
      `Search setting: ${radius || 'parcel only'}. Verify sheet coverage and compare z16 red pixels to the parcel by shortest distance.`),
    source: UI.faultSource, sourceUrl: faultCatalog, retrievedAt: result?.retrievedAt ?? '',
    confidence: hasEvidence ? 'estimated' : 'unknown', knownFraction: hasEvidence ? 1 : 0, scored: false,
  }), [external, hasEvidence, radius, state, pending, result?.retrievedAt])
  return { metric, pending, failed: state === 'failed' }
}
