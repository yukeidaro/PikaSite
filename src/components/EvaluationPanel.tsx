import { useMapPicker, type Comparison } from './useMapPicker'
import { facts, type Section } from './siteBrief'
import { BriefSection } from './BriefSection'
import { gsiLineLabel, gsiFailure, gsiEmpty } from '../engine/powerLabels'
import { projectDecision, capacityNote } from '../engine/project'
import { fittingTarget } from '../engine/project'
import { sitePlace } from '../engine/addressLots'
import { lotText, lotNote } from '../engine/lots'
import { isInzai } from '../engine/inquiryState'
import { checkLine, countProgress, itemProgress } from '../engine/officeProgress'
import { RouteCandidates } from './RouteCandidates'
import { FiveQuestions } from './FiveQuestions'
import { FiberReply } from './FiberReply'
import type { Inquiry } from '../engine/inquiries'
import type { InquiryRecords } from '../types'
import { text } from '../types'
import { lazy, Suspense, useEffect, useState } from 'react'
// Loaded on first use: the guidance shares modules with the survey and report chunks.
const UtilityGuidance = lazy(() => import('./UtilityGuidance').then(module => ({ default: module.UtilityGuidance })))
import type { Assumptions, Evaluation, Lang, Metric, Site, Verdict } from '../types'
import { CATEGORY_LABELS, CONFIDENCE, METRIC_VERDICTS, tr } from '../i18n'
import { nextActions } from '../engine/nextActions'
import { SCORING_EXPLANATION } from '../engine/evaluate'
import type { UiKey } from '../i18n'
import { Icon, Tip } from './ui'
import { jstDate } from '../format'
import { answerOnFile, powerAnswerSummary, separationTitle } from '../engine/powerAnswer'
import { separationValue } from '../engine/residenceSeparation'
import { lazyRetry } from '../lazyRetry'

const BuildingEnvelope = lazyRetry(() => import('./BuildingEnvelope'))

export function MetricRow({ metric, lang, children, mapEvents }: { mapEvents?:React.HTMLAttributes<HTMLElement>; metric: Metric; lang: Lang; children?: React.ReactNode }) {
  return <details className="metric-row" data-testid={`metric-${metric.id}`}>
    <summary {...mapEvents}><span className={`status-dot ${metric.verdict}`} /><span className="metric-main"><span className="metric-label">{metric.label[lang]}</span><strong>{metric.value[lang]}</strong>{children}</span><Icon name="chevron" size={14} /></summary>
    <div className="metric-detail">
      <span className={`badge ${metric.verdict}`}>{METRIC_VERDICTS[metric.verdict][lang]}</span>
      <p>{metric.detail[lang]}</p>
      <dl><dt>{tr('method', lang)}</dt><dd>{metric.formula[lang]}</dd><dt>{tr('source', lang)}</dt><dd>{metric.sourceUrl ? <a href={metric.sourceUrl} target="_blank" rel="noreferrer">{metric.source[lang]} ↗</a> : metric.source[lang]}</dd><dt>{tr('retrieved', lang)}</dt><dd className="mono">{metric.retrievedAt ? jstDate(metric.retrievedAt, lang) + ' JST' : text('未取得', 'Not retrieved')[lang]}</dd><dt>{tr('confidence', lang)}</dt><dd>{CONFIDENCE[metric.confidence][lang]}</dd></dl>
    </div>
  </details>
}

export function FitDetails({ result, assumptions, lang }: { result: Evaluation; assumptions: Assumptions; lang: Lang }) {
  const f = result.fit
  const [rackScenario, setRackScenario] = useState(false)
  const rows: { label: UiKey; value: string }[] = [
    { label: 'buildableArea', value: `${(f.innerAreaM2 / 10000).toFixed(2)} ha` },
    { label: 'shapeEfficiency', value: `${((f.shapeEfficiency ?? 0) * 100).toFixed(1)}%` },
    { label: 'hallFloorArea', value: `${f.floorAreaM2.toFixed(0)} m²` },
    { label: 'footprint', value: `${f.footprintM2.toFixed(0)} m²` },
    { label: 'receiving', value: `${f.mva.toFixed(1)} MVA` },
    { label: 'receivingDemand', value: `${Math.round(f.supplyKw).toLocaleString(lang)} kW` },
    { label: 'voltage', value: f.voltage },
    { label: 'transformers', value: `${f.transformers} × ${assumptions.transformerMva} MVA` },
    { label: 'generators', value: `${f.generators} × ${assumptions.generatorMw} MW` },
    { label: 'target', value: assumptions.targetStated ? `${assumptions.targetMw} MW` : text("未入力","Not stated")[lang] },
    { label: 'requiredArea', value: f.requiredAreaM2 === null ? '—' : `${(f.requiredAreaM2 / 10000).toFixed(2)} ha` },
  ]
  return <div className="fit-details">
    <div className="capacity-hero"><span>{tr(result.knockouts.length ? 'blockedCapacity' : 'capacity', lang)}<span className="tag">{tr('concept', lang)}</span></span><strong data-testid="fit-mw">{f.itMw.toFixed(1)}<small>MW</small></strong></div>
    {f.itMw > 0 && f.itMw < f.rackPotentialMw - .01 && <p className="capacity-bottleneck">{tr('plantBottleneck', lang)} ({f.rackPotentialMw.toFixed(1)} MW → {f.itMw.toFixed(1)} MW)</p>}
    {f.reason && <div className="notice warning">{f.reason[lang]}</div>}
    {f.platformWarning && <p className="capacity-bottleneck">{f.platformWarning[lang]}</p>}
    <details className="method-details fit-caveats"><summary>{tr('caveats', lang)}<Icon name="chevron" size={14} /></summary>
      <p>{tr('testFitHint', lang)}</p>
      <p>{tr('emergencyUnknown', lang)}</p>
      <p>{tr('coolingUnknown', lang)}</p>
      {f.accessWarning && <p>{f.accessWarning[lang]}</p>}
      {!f.platformWarning && <p>{tr('terrainAssumption', lang)}</p>}
    </details>
    <dl className="fit-values">
      {rows.map(({ label, value }) => <div key={label}><dt>{tr(label, lang)}</dt><dd className="mono">{value}</dd></div>)}
    </dl>
    {assumptions.targetStated && <div className={`notice ${f.targetFits ? 'success' : 'warning'}`}><Icon name={f.targetFits ? 'check' : 'info'} /><span>{tr(f.targetFits ? 'targetFits' : 'targetNoFit', lang)}</span></div>}
    <details className="method-details" open={rackScenario} onToggle={event => setRackScenario(event.currentTarget.open)}><summary>{tr('method', lang)}<Icon name="chevron" size={14} /></summary>
      <p>{tr('fitMethod', lang)}</p>
      <p className="mono small">min({f.rackPotentialMw.toFixed(2)} MW, {f.equipmentLimitMw.toFixed(2)} MW) = {f.itMw.toFixed(2)} MW</p>
      <p>{tr('voltageHint', lang)}</p><p>{tr('equipmentHint', lang)}</p>
      <p>{tr('officialCoverage', lang)}</p>
      <p className="small">{tr('fitSources', lang)}</p>
    </details>
  </div>
}

type Props = { comparison?:Comparison; sectionRequest:{section:Section}|null; jump:(section:Section)=>void; evaluationPending:boolean;powerError:boolean; dirty:boolean; isSaved: boolean; onCheckMap: () => void; onInquiryView: (visible: boolean) => void; records: InquiryRecords; items: Inquiry[]; external: boolean;
  inquiries: (target: { id: string } | null) => React.ReactNode
  needsLotCounts: boolean
  pending: string[]
  inquiryProgress?: string
  layoutTools?: React.ReactNode
  site: Site | null; result: Evaluation | null; assumptions: Assumptions; lang: Lang; loading: boolean; stages: string[]
  boundaryEdited: boolean; capturing: boolean; drawing: boolean
  onRename: (name: string) => void
  requestedInquiry: {id: string} | null; onAddress: (key: 'addressText' | 'lotText', value: string) => void
  onEvaluate: () => void; onSample: () => void; onSave: () => void; onSurvey: () => void; onReport: () => void; onDraft: () => void; onFlood: () => void; onAssumptions: () => void
}
/** How to apply to the utility, under the power question. The guidance loads when the user opens it. */
function PowerApply({ site, result, assumptions, lang }: { site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang }) {
  const [opened, setOpened] = useState(false)
  return <details className="power-apply" data-testid="power-apply" onToggle={event => { if (event.currentTarget.open) setOpened(true) }}>
    <summary>{text('電力会社への申込み（事前検討）の書式と案内', 'How to apply to the utility: forms and guide')[lang]}</summary>
    {opened && <Suspense fallback={<p className="small">{text('読み込み中…', 'Loading…')[lang]}</p>}><UtilityGuidance site={site} result={result} assumptions={assumptions} lang={lang} copy={value => void navigator.clipboard?.writeText(value).catch(() => undefined)} /></Suspense>}
  </details>
}
export function EvaluationPanel({ comparison,sectionRequest,jump,evaluationPending,powerError,dirty,isSaved, onCheckMap, onInquiryView, requestedInquiry, onAddress, records, items, external, pending, needsLotCounts, inquiries, inquiryProgress, layoutTools, site, result, assumptions, lang, loading, stages, boundaryEdited, capturing, drawing, onRename, onEvaluate, onSample, onSave, onSurvey, onReport, onDraft, onFlood, onAssumptions }: Props) {
  const picker=useMapPicker(!drawing && !loading ? comparison : undefined,site,result,lang)
  const [tab, setTab] = useState<'evidence' | 'fit' | 'inquiries'>('evidence')
  useEffect(()=>{
    if (!sectionRequest) return
    const section=sectionRequest.section
    setTab(section==='fit'?'fit':'evidence')
    const raf=requestAnimationFrame(()=>{
      const target=document.getElementById('brief-'+section)
      if (target instanceof HTMLDetailsElement) target.open=true
      target?.scrollIntoView({block:'start'})
      ;(target?.querySelector('summary') ?? target)?.focus({preventScroll:true})
    })
    return ()=>cancelAnimationFrame(raf)
  },[sectionRequest])
  useEffect(() => {
    onInquiryView(tab === 'inquiries' && !!result && !drawing)
    return () => onInquiryView(false)
  }, [tab, result, drawing, onInquiryView])
  const [target, setTarget] = useState<{ id: string } | null>(null)
  const openInquiry = (id?: string) => {
    setTarget(id ? { id } : null)
    setTab('inquiries')
  }
  const [lastRequest, setLastRequest] = useState(requestedInquiry)
  if (requestedInquiry !== lastRequest) {
    setLastRequest(requestedInquiry)
    if (requestedInquiry) openInquiry(requestedInquiry.id)
  }
  const decision = result && projectDecision(result, assumptions, records, lang)
  const cards = {
    short: [[decision?.short, text('電力会社に再照会', 'Ask the utility again')[lang]].filter(Boolean).join(' · '), 'openReplies', 'power', () => openInquiry('utility')],
    lots: [lang === 'ja' ? '筆数・地権者を登記で確認' : 'Check lots and landowners in the registry', 'registryCheck', 'regulation', () => openInquiry('lots')],
    draft: [result?.powerAnswer ? answerOnFile[lang] : tr('nextPower', lang), 'makeDraft', 'power', onDraft],
    planning: [tr('nextPlanning', lang), 'openPlanning', 'regulation', () => openInquiry('planning')],
    contact: [`${tr('contactOffices', lang)} · ${inquiryProgress}`, 'aiContact', 'list', () => openInquiry()],
    done: [tr('nextDone', lang), 'openReplies', 'check', () => openInquiry()],
    report: [tr('nextReport', lang), 'createReport', 'report', onReport],
    blocker: [tr('nextBlocker', lang), 'createReport', 'report', onReport],
  } as const
  if (drawing) return <aside className="evaluation-panel drawing-panel">{site && <div className="panel-title"><span className="eyebrow">{tr('drawingNewParcel', lang)}</span><h1>{site.name[lang]}</h1><p className="location-line">{sitePlace(site,lang)}</p></div>}<div className="not-evaluated" role="status"><Icon name="draw" size={36} /><h2>{tr('drawingNewParcel', lang)}</h2><p>{tr('drawingPreviousHidden', lang)}</p></div></aside>
  if (!site) return <aside className="evaluation-panel empty-panel">
    <div className="empty-illustration" aria-hidden="true"><div className="iso-grid" /><div className="iso-site"><span /><span /><span /></div><div className="illustration-pin"><Icon name="pin" size={23} /></div></div>
    <span className="eyebrow">{tr('screening', lang)}</span><h1>{tr('emptyTitle', lang)}</h1><p>{tr('emptyBody', lang)}</p>
    <button className="button primary wide" onClick={onSample}>{tr('startSample', lang)}<Icon name="arrow" /></button>
    <div className="empty-footer"><Icon name="info" /><p>{tr('disclaimer', lang)}</p></div>
  </aside>
  const flood = result?.categories.find(c => c.id === 'hazards')?.metrics.find(m => m.id === 'flood')
  const floodBlocker = result?.knockouts.some(reason => reason.code === 'flood') ?? false
  const reasons: { label: string; detail: string; verdict: Verdict }[] = result ? [
    ...result.knockouts.map(reason => ({ label: reason.code === 'residential' ? tr('residentialShort', lang) : reason.code === 'flood' ? tr('floodBlockerShort', lang) : reason.code === 'no-fit' ? tr('noFitShort', lang) : reason.code === 'area' ? tr('areaShort', lang) : reason.code === 'landslide' ? tr('landslideShort', lang) : reason[lang], detail: reason[lang], verdict: 'fail' as const })),
    ...result.evidenceWarnings.map(warning => ({ label: (warning.summary ?? warning)[lang], detail: warning[lang], verdict: 'caution' as const })),
    ...result.categories.flatMap(c => c.metrics).filter(m => m.verdict === 'fail' && !result.knockouts.some(reason => reason.metricId === m.id)).map(m => ({ label: `${m.label[lang]} · ${m.value[lang]}`, detail: m.detail[lang], verdict: m.verdict })),
    ...(flood && !floodBlocker && !result.evidenceWarnings.some(w => w.code === 'hazards-insufficient') ? [{ label: tr(flood.verdict === 'pass' ? 'floodOutsideShort' : flood.verdict === 'unknown' ? 'insufficientEvidence' : 'floodMappedShort', lang), detail: flood.detail[lang], verdict: flood.verdict === 'unknown' ? 'caution' as const : flood.verdict }] : []),
    { label: `${tr('gridDistance', lang)} · ${result.nearest66 ? `${result.nearest66.registeredName || result.nearest66.name} · ${text("直線","Straight line")[lang]} ${result.nearest66.km.toFixed(2)} km` : tr('dataFailed', lang)}`, detail: tr('gridWarning', lang), verdict: result.nearest66 && result.nearest66.km <= 5 ? 'pass' : 'caution' },
    { label: `${tr('siteArea', lang)} · ${(result.areaM2 / 10000).toFixed(2)} ha`, detail: tr('illustrative', lang), verdict: result.areaM2 >= assumptions.minAreaHa * 10000 ? 'pass' : 'fail' },
  ] : []
  const tiles = facts(result,lang,assumptions.targetStated ? assumptions.targetMw : undefined)
  return <aside className="evaluation-panel" aria-label={tr('results', lang)}>
    <div className="panel-title"><h1>{site.name[lang]}</h1><div className="location-line"><Icon name="pin" size={13} /><span>{sitePlace(site,lang)}</span>{site.boundaryBasis && <Tip label={tr('boundaryBasis', lang)} className="boundary-basis"><b>{tr('boundaryBasis', lang)}</b><br />{site.boundaryBasis[lang]}</Tip>}</div><details className="site-edit" key={site.id}><summary><span>{[site.addressText, site.lotText].filter(Boolean).join(' ') || text('住所・地番', 'Address and lot')[lang]}</span><b>{text('編集','Edit')[lang]}</b><Icon name="chevron" size={14} /></summary>{site.id.startsWith('parcel-') && <label className="candidate-name">{tr('candidateName', lang)}<input value={site.name[lang]} maxLength={100} onChange={event => onRename(event.target.value)} /></label>}
      {(['addressText', 'lotText'] as const).map(key => <label className="candidate-name" key={key}>{(key === 'addressText' ? text('住所', 'Address') : text('地番', 'Lot numbers'))[lang]}<input aria-label={(key === 'addressText' ? text('住所', 'Address') : text('地番', 'Lot numbers'))[lang]} value={site[key] ?? ''} onChange={event => onAddress(key, event.target.value)} /></label>)}</details></div>
    <div className="fact-grid">{tiles.map(f=>{
      const busy=loading || evaluationPending
      const failed=f.section==='power' && !busy && (result?.powerFailed || powerError)
      const status=failed?'unknown':f.status
      const number = /^(\d+[.]\d+) (ha|km)$/.exec(f.value)
      const link=!busy && !failed ? f.section==='hazards' ? picker.metric(f.hazardId??'flood') ?? picker.handlers(11) : picker.handlers(f.section==='regulation'?1:undefined) : undefined
      return <button {...link} key={f.section} title={!busy && f.section === 'hazards' ? f.tooltip : undefined} aria-busy={busy} disabled={!failed && (!result || busy)} onClick={()=>{link?.onClick();if(failed)onEvaluate();else jump(f.section)}}>
        <span>{f.title}</span>{busy ? <strong className="fact-skeleton" aria-label={tr('evaluating',lang)}>&nbsp;</strong> : <strong>{failed?text('取得できませんでした','Could not retrieve data')[lang]:!result ? text('未評価','Not evaluated')[lang] :number ? <>{number[1]} <em>{number[2]}</em></> : f.value}</strong>}
        <small>{busy?text('取得中…','Loading…')[lang]:failed?tr('retry',lang):result && f.note}</small>
        {result && !busy && status !== 'pending' && <small><i className={'status-dot '+({estimate:'unknown',office:'caution',unknown:'unknown'}[status])}/>{({estimate:text('目安（公開データ）','Estimate (public data)'),office:text('窓口確認が必要','Office confirmation needed'),unknown:text('不明','Unknown')})[status][lang]}</small>}
      </button>
    })}</div>
    {picker.controls}
    {loading ? <div className="loading-state" role="status" aria-live="polite">
      <div className="loader-ring" /><h2>{tr('evaluating', lang)}</h2><p>{tr('progressHint', lang)}</p>
      {(['power', 'hazards', 'site', 'regulation', 'fit'] as const).map(stage => <div className={`loading-step ${stages.includes(stage) ? 'complete' : ''}`} key={stage} data-stage={stage}><span>{stages.includes(stage) ? <Icon name="check" size={14} /> : <span className="step-pulse" />}</span>{stage === 'fit' ? tr('fitStage', lang) : CATEGORY_LABELS[stage][lang]}</div>)}
    </div> : !result || !decision ? <div className="not-evaluated"><Icon name="draw" size={36} /><h2>{tr(boundaryEdited ? 'boundaryChanged' : 'parcelReady', lang)}</h2>{drawing && <button className="button primary wide" onClick={onEvaluate}>{tr('evaluate', lang)}<Icon name="arrow" /></button>}</div> : <>
        <div className={`result-overview ${decision.verdict}`} data-testid="evaluation-result" data-verdict={decision.verdict}>
          <div className="result-line" title={`${tr('evaluated', lang)} · ${jstDate(result.evaluatedAt, lang)} JST`}><span className={`verdict-label ${decision.verdict}`}><span className="status-dot" />{[decision.label, fittingTarget(result, assumptions, lang), capacityNote(result, lang)].filter(Boolean).join(' · ')}</span></div>
          {items.length > 0 && <button type="button" className="check-line" data-testid="check-line" onClick={() => openInquiry()}>{checkLine(countProgress(itemProgress(items, records, jstDate(new Date().toISOString()))), lang)}</button>}
          {result.powerAnswer && <p className="small" data-testid="imported-power-answer">{powerAnswerSummary(result.powerAnswer, assumptions.powerAnswerMaxMonths, lang)}</p>}
          {result.separation && <p className="small"><strong>{separationTitle[lang]}</strong> · {separationValue(result.separation, lang)}</p>}
          {site.importNotes && <p className="small"><strong>{text('取込メモ', 'Import notes')[lang]}</strong> · {site.importNotes}</p>}
          {result.knockouts.length > 0 && <p className="knockout-reason" title={result.knockouts[0][lang]}>{reasons[0].label}</p>}
          <div className={`score-line ${result.knockouts.length ? 'reference-score' : ''}`}><div className="score-number"><strong data-testid="score">{result.score}</strong><span>/ 100</span></div><div className="score-caption">{tr(result.knockouts.length ? 'referenceScore' : 'score', lang)}</div></div>
          <BriefSection id="reasons" heading={tr('results',lang)}><div className="top-reasons" data-testid="top-reasons">
            {reasons.slice(0, 3).map((reason, index) => <p className={reason.verdict} key={index} title={reason.detail}><span className={`status-dot ${reason.verdict}`} /><span>{reason.label}</span></p>)}
          </div></BriefSection>
        </div>
      <div className="panel-action-region"><div className="panel-scroll">
        {/* What decides the site comes first: the five questions, then the next step, then the reference score details. */}
        <BriefSection id="questions" initial heading={text('事業性評価の主要確認事項（5項目）','Five key feasibility criteria')[lang]}><FiveQuestions required={decision.required} wanted={assumptions.supplyDate} power={site && <PowerApply site={site} result={result} assumptions={assumptions} lang={lang} />} result={result} items={items} records={records} lang={lang} compact /></BriefSection>
        <BriefSection id="actions" className="next-actions" initial heading={tr('nextActions', lang)}>
          <ol>{nextActions(result, pending, needsLotCounts, !!decision.short).map((action, index) => {
            if (action === 'parcel') return <li key={action}>
              <span className="action-number">{index + 1}</span><div>
                <strong>{text('地番から場所を特定する', 'Locate the parcel from its lot number')[lang]}</strong>
                <Tip label={text('地番を確認する理由','Why check the lot number?')[lang]}>
                {(isInzai(site) || (result.siteLots && result.siteLots.state !== 'no-data')) && <span>{lotText(result.siteLots)[lang]}</span>}
                <span>{text('地籍調査（土地の境界を確かめる調査）が終わっていない地域では、公図（登記所の地図）と現地がずれることがあります。まず対象の土地を確認します。', 'Where the survey of land boundaries is unfinished, the registry map and the actual location can differ. Confirm which land the lot number refers to first.')[lang]}</span>

                </Tip>
              </div>
              <button className="button secondary action-pill" onClick={onCheckMap}>{text('地図で確認','Check on map')[lang]}</button>
            </li>
            const [label, button, icon, click] = cards[action]
            return <li key={action}>
              <span className="action-number">{index + 1}</span>
              <div>
                <span data-testid={action === 'contact' || action === 'done' ? 'inquiry-progress' : undefined}>{label}</span>
              </div>
              <button className="button primary action-pill" title={action === 'draft' ? tr('gridWarning', lang) : undefined} disabled={capturing && (action === 'draft' || action === 'report' || action === 'blocker')} onClick={click}><Icon name={icon} size={16} />{tr(button, lang)}</button>
            </li>
          })}</ol>
        </BriefSection>
        <div className="tabs panel-tabs"><button onClick={() => setTab('evidence')} aria-selected={tab === 'evidence'} className={tab === 'evidence' ? 'active' : ''}>{tr('results', lang)}</button><button onClick={() => setTab('fit')} aria-selected={tab === 'fit'} className={tab === 'fit' ? 'active' : ''}><Icon name="cube" size={15} />{tr('layout', lang)}</button><button data-testid="open-inquiries" onClick={() => openInquiry()} aria-selected={tab === 'inquiries'} className={tab === 'inquiries' ? 'active' : ''}>{tr('inquiryCalls', lang)} <span className="inquiry-count">{pending.length}</span></button></div>
        {tab === 'inquiries' ? inquiries(target) : tab === 'fit' ? <div id="brief-fit" tabIndex={-1}>{capacityNote(result, lang)}{!result.ocean && <Suspense fallback={<p role="status">{tr('loadingView', lang)}</p>}><BuildingEnvelope site={site} result={result} assumptions={assumptions} lang={lang} /></Suspense>}{layoutTools}{result.ocean ? <OceanFitDetails result={result} assumptions={assumptions} lang={lang} /> : <FitDetails result={result} assumptions={assumptions} lang={lang} />}</div> : <div className="evidence-groups">
          <BriefSection id="coverage" className="category-card evidence-summary" heading={tr('completeness',lang)+' · '+result.completeness+'%'}>
            {capacityNote(result, lang)}
            <div className="headline-stats">
              <div><span className="stat-label">{tr(result.knockouts.length ? 'blockedCapacity' : 'capacity', lang)}<Tip label={tr('capacity', lang)}><p className="capacity-explainer">{tr(result.knockouts.length ? 'conceptCapacity' : 'capacityHelp', lang)}</p>{result.fit.itMw > 0 && result.fit.itMw < result.fit.rackPotentialMw - .01 && <p className="capacity-bottleneck">{tr('plantBottleneck', lang)}</p>}{result.fit.platformWarning && <p className="capacity-bottleneck">{result.fit.platformWarning[lang]}</p>}</Tip></span><strong><span data-testid="headline-mw">{result.fit.itMw.toFixed(1)}</span><small>MW</small></strong></div>
              <div><span className="stat-label">{tr('siteArea', lang)}</span><strong>{(result.areaM2 / 10000).toFixed(2)}<small>ha</small></strong></div>
            </div>
            <div className="completeness-line"><span>{tr('completeness', lang)}<Tip label={tr('completeness', lang)}><p>{tr('completenessHelp', lang)}</p><p>{tr('unknownCoverage', lang)}: {100 - result.hazardCompleteness}%</p></Tip></span><strong className="mono">{result.completeness}%</strong></div><div className="completeness-track"><div style={{ width: `${result.completeness}%` }} /></div>
            <div className="hazard-completeness"><span>{tr('hazardCompleteness', lang)}</span><strong className="mono" data-testid="hazard-coverage">{result.hazardCompleteness}%</strong></div>
            {result.knockouts.length > 0 && <details className="method-details"><summary>{tr('critical', lang)}<Icon name="chevron" size={14} /></summary>{result.knockouts.map((reason, i) => <p className="blocker-detail" key={i}>{reason[lang]}</p>)}</details>}
          </BriefSection>
          <h2>{text('項目別スコア（6項目）','Scores by category (6 categories)')[lang]}</h2>
          {result.categories.map(category => <BriefSection id={category.id} className="category-card" key={category.id} heading={<span className="category-heading"><Icon name={category.id} size={17} /><b>{(category.label ?? CATEGORY_LABELS[category.id])[lang]}</b><small>{tiles.find(f=>f.section===category.id)?.value ?? category.metrics[0]?.value[lang]}</small><span className="category-score mono" title={String(category.score)}>{Math.round(category.score)}<small>/{category.weight}{text('点',' pts')[lang]}</small></span></span>}>
            {result.evidenceWarnings.filter(warning => category.id === warning.category).map((warning, i) => <p className="evidence-warning" key={i}>{warning[lang]}</p>)}
            {category.id === 'hazards' && floodBlocker && <button className="text-button flood-evidence-link" onClick={onFlood}>{tr('showFlood', lang)} →</button>}
            {category.id === 'power' && (result.gsiLineKm !== undefined || result.gsiFailed) && <p>{result.gsiLineKm != null && <span className="badge caution">{text('一部確認','Partial')[lang]}</span>} {(result.gsiFailed ? gsiFailure : result.gsiLineKm != null ? gsiLineLabel(result.gsiLineKm) : gsiEmpty)[lang]}</p>}
            {category.metrics.map(metric => metric.id === 'lots' ? <div key={metric.id} className="lot-summary" data-testid="metric-lots"><strong>{metric.label[lang]}</strong><p>{lotText(result.siteLots)[lang]}</p><p>{lotNote[lang]}</p><p><a href="https://www.moj.go.jp/MINJI/minji05_00494.html" target="_blank" rel="noopener noreferrer">{text('登記所備付地図データ', 'Registry map data')[lang]}</a> · <a href="https://www1.touki.or.jp/service/" target="_blank" rel="noopener noreferrer">{text('登記情報提供サービス（有料）', 'View registry maps (paid service)')[lang]}</a> · <a href="https://www.chiseki.go.jp/map/" target="_blank" rel="noopener noreferrer">{text('地籍調査の進み具合', 'Land survey progress')[lang]}</a></p></div> : <MetricRow mapEvents={picker.metric(metric.id)} key={metric.id} metric={metric} lang={lang}>{metric.id === 'fiber' && <FiberReply record={records.fiber} maxMonths={assumptions.powerAnswerMaxMonths} lang={lang} />}</MetricRow>)}
            {category.id === 'power' && !result.ocean && <RouteCandidates result={result} lang={lang} external={external} />}
            {category.id === 'power' && <button className="text-button" onClick={onAssumptions}>{tr('supplyDate', lang)} / {tr('phasing', lang)} →</button>}
          </BriefSection>)}
          <details className="method-details"><summary>{tr('scoring', lang)}<Icon name="chevron" size={14} /></summary><p>{result.ocean ? (lang === 'ja' ? '各指標の平均（良好1 / 要確認0.6 / 懸念0 / 不明0.5）× 配点。海域版の配点は 水深・海底25、海象・災害20、漁業権・海域利用20、電力・陸揚げ15、航行・保守15、通信5（初期案）。不明は中立0.5で、安全の根拠ではありません。' : 'Mean metric score (pass 1 / review .6 / concern 0 / unknown .5) × weight. Ocean weights: depth & seabed 25, sea state 20, fisheries & sea use 20, power & landing 15, navigation & O&M 15, connectivity 5 (draft). Unknown is neutral .5, not evidence of safety.') : SCORING_EXPLANATION[lang]}</p><div className="weight-list">{result.categories.map(c => <span key={c.id}>{(c.label ?? CATEGORY_LABELS[c.id])[lang]} <b className="mono">{c.weight}</b></span>)}</div></details>
        </div>}
      </div>
      <div className="panel-actions"><button className="button secondary" onClick={onSave}><Icon name="save" />{dirty ? text('保存後に変更あり · 保存し直す','Changes since save · Save again')[lang] : isSaved ? text('保存済み','Saved')[lang] : tr('save', lang)}</button><button className="button primary" disabled={capturing} onClick={onReport}><Icon name="report" />{tr('createReport', lang)}</button>{!result.ocean && <button className="button secondary" onClick={onSurvey}>{text('調査成果表・用地調査票','Survey results and land survey sheet')[lang]}</button>}</div></div>
    </>}
  </aside>
}

export function OceanFitDetails({ result, assumptions, lang }: { result: Evaluation; assumptions: Assumptions; lang: Lang }) {
  const f = result.fit, o = result.ocean!
  const ja = lang === 'ja'
  const rows: [string, string][] = [
    [ja ? 'ポッド数' : 'Pods', `${o.pods}`],
    [ja ? 'ポッド寸法（Natick型相当）' : 'Pod size (Natick-class)', '12 m × 3 m'],
    [ja ? 'ポッド間隔' : 'Pod spacing', `${o.spacingM} m`],
    [ja ? '1基あたり' : 'Per pod', `${o.podRacks} ${ja ? 'ラック' : 'racks'} × ${assumptions.rackKw} kW = ${o.podKw} kW`],
    [ja ? '配置可能な海域' : 'Usable sea area', `${(f.innerAreaM2 / 10000).toFixed(2)} ha`],
    [ja ? '受電容量（PUE込み）' : 'Receiving (incl. PUE)', `${f.mva.toFixed(1)} MVA`],
    [ja ? (o.depthMeasured ? '水深（推定・平均）' : '想定水深') : (o.depthMeasured ? 'Depth (estimated mean)' : 'Assumed depth'), `${o.assumedDepthM} m`],
    [ja ? '水圧（最深部）' : 'Pressure (deepest)', `${o.pressureMpa.toFixed(2)} MPa`],
    [ja ? '海底＋陸上ケーブル' : 'Subsea + onshore cable', o.cableKm === null ? '—' : `≈ ${o.cableKm.toFixed(1)} km`],
    [ja ? '目標IT容量' : 'Target IT', assumptions.targetStated ? `${assumptions.targetMw} MW` : text('未入力','Not stated')[lang]],
    [ja ? '目標に必要な海域' : 'Sea area for target', f.requiredAreaM2 === null ? '—' : `${(f.requiredAreaM2 / 10000).toFixed(1)} ha`],
  ]
  return <div className="fit-details">
    <div className="section-kicker"><Icon name="cube" /><span>{ja ? 'ポッドの概念配置' : 'Pod concept layout'}</span><span className="tag">{tr('concept', lang)}</span></div>
    <div className="capacity-hero"><span>{tr('capacity', lang)}</span><strong data-testid="fit-mw">{f.itMw.toFixed(1)}<small>MW</small></strong></div>
    <p className="muted small">{ja ? '密閉したポッドを海底に並べ、海水で冷やします。ポッドの寸法・間隔・ラック数は先行事例（Microsoft Natick）を参考にした仮定です。' : 'Sealed pods on the seabed, cooled by seawater. Size, spacing and racks are assumptions based on Microsoft Natick.'}</p>
    <p className="muted small">{ja ? '費用：ポッド本体・IT機器・海底ケーブル・陸揚げ局・設置工事・漁業補償・環境調査・保守の積み上げで算出予定（単価は調査中）。' : 'Cost: to be built up from pods, IT, subsea cable, landing station, installation, fisheries compensation, surveys and O&M (unit costs under research).'}</p>
    <dl className="fit-values">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="mono">{value}</dd></div>)}</dl>
    {assumptions.targetStated && <div className={`notice ${f.targetFits ? 'success' : 'warning'}`}><Icon name={f.targetFits ? 'check' : 'info'} /><span>{f.targetFits ? (ja ? '目標容量を満たします' : 'Meets target') : (ja ? `目標${assumptions.targetMw} MWには約${((f.requiredAreaM2 ?? 0) / 10000).toFixed(1)} haの海域が必要です` : `Target needs ≈${((f.requiredAreaM2 ?? 0) / 10000).toFixed(1)} ha of sea`)}</span></div>}
  </div>
}
