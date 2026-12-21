import { buildingEnvelope } from '../engine/buildingEnvelope'
import { jstDate } from '../format'
import { tr } from '../i18n'
import { lazyRetry } from '../lazyRetry'
import { Suspense, useState } from 'react'
import { text, type Assumptions, type Evaluation, type Lang, type Site } from '../types'
import { SectionBoundary } from './ui'

const SitePlan = lazyRetry(() => import('./SitePlan'))

export default function BuildingEnvelope({ site, result, assumptions, lang }: {
  site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang
}) {
  const [plan, setPlan] = useState(false)
  const envelope = buildingEnvelope(result, assumptions)
  const confirm = tr('envelopeConfirm', lang)
  const measurement = (value: number | undefined, unit: string, digits = 0) => value === undefined
    ? confirm : `${value.toLocaleString(lang, { maximumFractionDigits: digits })}${unit.replace(/^ /, '\u00a0')}`
  const source = result.categories.find(c => c.id === 'regulation')?.metrics.find(m => m.id === 'coverageFar')
  const floorCount = text(`${envelope.floors}階`, `${envelope.floors} ${envelope.floors === 1 ? 'storey' : 'storeys'}`)[lang]
  const concept = envelope.floors === undefined ? tr('envelopeNoFit', lang)
    : `${floorCount} · ${measurement(envelope.floorAreaM2, ' m²')}`
  return <section className="envelope-details" aria-labelledby="building-envelope-title">
    <h2 id="building-envelope-title">{tr('buildingEnvelope', lang)}</h2>
    <dl className="fit-values">
      <div><dt>{tr('envelopeCoverage', lang)}</dt><dd>{measurement(envelope.coverage, '%', 2)}</dd></div>
      <div><dt>{tr('envelopeFar', lang)}</dt><dd>{measurement(envelope.far, '%', 2)}</dd></div>
      <div><dt>{tr('envelopeFootprint', lang)}</dt><dd>{measurement(envelope.maxFootprintM2, ' m²')}</dd></div>
      <div><dt>{tr('envelopeFloorArea', lang)}</dt><dd>{measurement(envelope.maxFloorAreaM2, ' m²')}</dd></div>
      <div><dt>{tr('envelopeHeightShadow', lang)}</dt><dd>{confirm}</dd></div>
      <div><dt>{tr('envelopeConcept', lang)}</dt><dd>{concept}</dd></div>
    </dl>
    <p className="small">{tr('envelopeBasis', lang)} {source?.sourceUrl && <a href={source.sourceUrl} target="_blank" rel="noreferrer">{source.source[lang]}{source.retrievedAt && ` · ${jstDate(source.retrievedAt, lang)}`}</a>}</p>
    <p>{tr('envelopeIt', lang)} <strong>{envelope.buildingItMw === undefined ? tr('envelopeNoFit', lang) : measurement(envelope.buildingItMw, ' MW', 2)}</strong></p>
    {result.fit.features.features.length > 0 && <button className="button secondary" onClick={() => setPlan(true)}>{tr('sitePlan', lang)}</button>}
    {plan && <SectionBoundary lang={lang} modalTitle={tr('sitePlan', lang)} onClose={() => setPlan(false)}>
      <Suspense fallback={<p role="status">{tr('loadingView', lang)}</p>}>
        <SitePlan site={site} result={result} assumptions={assumptions} lang={lang} onClose={() => setPlan(false)} />
      </Suspense>
    </SectionBoundary>}
  </section>
}
