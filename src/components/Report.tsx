import { Feedback } from '../backend/launcher'
import { recordUsage } from '../backend/client'
import { SurveyDeliverable,type SurveyState } from './SurveyDeliverable'
import { sitePlace } from '../engine/addressLots'
import { UtilityFormDraft } from './UtilityFormDraft'
import { text } from '../types'
import { projectDecision, capacityNote } from '../engine/project'
import { FiveQuestions } from './FiveQuestions'
import { FiberReply } from './FiberReply'
import { LotSource } from './LotSource'
import { routeScoring } from '../engine/evaluate'
import { RouteCandidates } from './RouteCandidates'
import { checklist, marks } from '../engine/checklist'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { centroid } from '@turf/turf'
import type { Assumptions, Evaluation, Evidence, InquiryRecords, Lang, MunicipalData, Site } from '../types'
import { planningBasis,planningSource } from '../engine/planningData'
import { landSources,landNames,landBasis,okayamaNote } from '../engine/landUseData'
import { fillBasis, fillSource } from '../engine/fillRegulation'
import { FACILITY_LABELS, ASSUMPTION_FIELDS, PRIORITIES, priorityLabel, GSI_DEM_DOC, HAZARD_CATALOG, ZONING_CATALOG } from '../config'
import { CATEGORY_LABELS, METRIC_VERDICTS, tr } from '../i18n'
import { DraftEditor, draftHeading } from './DraftEditor'
import { DraftMail } from './DraftMail'
import { projectRead, projectWrite } from '../backend/cloudStore'
import { draftBody, draftFacts } from '../engine/draft'
import { powerAnswerSummary } from '../engine/powerAnswer'
import { reportMetrics } from '../engine/evaluate'
import { reverseAddress } from '../data'
import { Icon, Modal } from './ui'
import { coordinates, jstDate, planSummary } from '../format'
import { emptyRecord, generateInquiries, inquiryProgress, INQUIRY_UI, STATUS_LABELS } from '../engine/inquiries'
import { OfficeContact, RegulatorySources, SiteRuleChecks } from './InquirySources'
import { InquiryAnswerEvidence } from './InquiryAnswerEvidence'
import { addEvent, checkLine, countProgress, evidenceText, itemProgress, officeOutcome, OUTCOME_LABELS, prefectureOutcome, PROGRESS_TITLE, stuckReason } from '../engine/officeProgress'
import { BEFORE_BOUNDARY, hasRecordedAnswer, hasRecordedUtilityValues, PUBLIC_PREDICTIONS } from '../engine/inquiryAnswers'

function subscribeDraft(refresh: () => void) {
  window.addEventListener('pika:projects',refresh)
  window.addEventListener('storage',refresh)
  return () => { window.removeEventListener('pika:projects',refresh); window.removeEventListener('storage',refresh) }
}

type Props = { updateInquiry: (id:string, record:InquiryRecords[string]) => boolean; surveyState:SurveyState; frontage?: import('../engine/frontage').Frontage; onInquiry: (id: string) => void; inquiries: InquiryRecords; municipal: MunicipalData | null; site: Site; result: Evaluation; evidence: Evidence | null; assumptions: Assumptions; onChange: (values: Assumptions) => void; snapshot: string | null; lang: Lang; initialTab: 'report' | 'draft'; external: boolean; onClose: () => void }
export function Report({ updateInquiry, surveyState,frontage, onInquiry, inquiries, municipal, site, result, evidence, assumptions, onChange, snapshot, lang, initialTab, external, onClose }: Props) {
  const [tab, setTab] = useState<'report' | 'draft'>(initialTab)
  const [formsReady, setFormsReady] = useState(false)
  const [printInquiries, setPrintInquiries] = useState(false)
  const [address, setAddress] = useState<string | null>(site.reverseLocality ?? null)
  const [addressState, setAddressState] = useState<'idle' | 'loading' | 'ok' | 'error'>(site.localityVerified ? 'ok' : 'idle')
  const [lookup, setLookup] = useState(0)
  const [copiedDraft, setCopiedDraft] = useState<string | null>(null)
  const [copyError, setCopyError] = useState(false)
  const decision = projectDecision(result, assumptions, inquiries, lang)
  const fit = result.fit
  const facts = draftFacts(site, result, assumptions, lang, address, addressState === 'ok')
  const generated = draftBody(facts, lang, site.powerAnswer && powerAnswerSummary(site.powerAnswer, assumptions.powerAnswerMaxMonths, lang))
  const key = 'pika:draft:' + site.id
  const edited = useSyncExternalStore(subscribeDraft, () => projectRead(key, localStorage), () => null)
  const draft = edited ?? generated
  function saveDraft(value: string | null) {
    projectWrite(key,value,localStorage)
    window.dispatchEvent(new CustomEvent('pika:projects',{detail:key}))
  }
  const plan = planSummary(assumptions.phasing)
  const items = generateInquiries(site, result, assumptions, municipal)
  const progress = itemProgress(items, inquiries, jstDate(new Date().toISOString()))
  const outcomeText = (id: string, record?: InquiryRecords[string]) => {
    const office = officeOutcome(record), prefecture = prefectureOutcome(id, record)
    return [office && ` · ${lang === 'ja' ? '結果' : 'Result'}: ${OUTCOME_LABELS[office][lang]}`,
      prefecture && ` · ${lang === 'ja' ? '県の結果' : 'Prefecture result'}: ${OUTCOME_LABELS[prefecture][lang]}${record?.prefecture?.note ? `（${record.prefecture.note}）` : ''}`].filter(Boolean).join('')
  }
  useEffect(() => {
    if (!lookup || !external) return
    const controller = new AbortController()
    reverseAddress(centroid(site.polygon).geometry.coordinates, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]))
      .then(value => { if (!controller.signal.aborted) { setAddress(value.address); setAddressState('ok') } })
      .catch(() => { if (!controller.signal.aborted) setAddressState('error') })
    return () => controller.abort()
  }, [site, lookup, external])
  const copy = async () => {
    try { await navigator.clipboard.writeText(draft); setCopiedDraft(draft); void recordUsage('inquiry_copy', site.id); setCopyError(false) }
    catch { setCopyError(true) }
  }
  const unknownMetrics = result.categories.flatMap(c => c.metrics).filter(m => m.verdict === 'unknown' || m.partial)
  const checks = checklist(result,evidence,assumptions,lang)
  const sources = [
    { title: tr('gsiSource', lang), url: GSI_DEM_DOC, date: evidence?.terrain.retrievedAt },
    { title: tr('hazardSource', lang), url: HAZARD_CATALOG, date: evidence?.hazards.flood.retrievedAt },
    { title: '© OpenStreetMap contributors · ODbL', url: 'https://www.openstreetmap.org/copyright', date: evidence?.power.retrievedAt },
    { title: planningBasis[lang]+' · CC BY 4.0', url: planningSource, date:result.planning?.state==='ready'?result.planning.retrievedAt:undefined },
    ...landSources.map((url,i)=>({url,title:[landNames[5],landNames[11],landNames[14]][i][lang]+' · '+landBasis[lang]+' · CC BY 4.0 · '+okayamaNote[lang],date:result.landUse?.state==='ready'?result.landUse.retrievedAt:undefined})),
    { title: fillBasis[lang]+' · CC BY 4.0', url: fillSource, date:result.fill && 'shares' in result.fill ? result.fill.retrievedAt : undefined },
    { title: tr('zoningSource', lang), url: ZONING_CATALOG, date: evidence?.zoning.retrievedAt },
  ]
  return <Modal title={tr('reportTitle', lang)} lang={lang} onClose={onClose} className="report-dialog">
    <div className="report-toolbar no-print"><Feedback inline page="report" lang={lang} /><div className="tabs"><button className={tab === 'report' ? 'active' : ''} onClick={() => setTab('report')}><Icon name="report" />{tr('report', lang)}</button><button className={tab === 'draft' ? 'active' : ''} onClick={() => setTab('draft')}><Icon name="power" />{tr('draft', lang)}</button></div>{tab === 'report' ? <button className="button primary small-button" disabled={!formsReady || surveyState.allLoading || surveyState.roadLoading || !!surveyState.pending.length} onClick={() => { void recordUsage('export', site.id); window.print() }}><Icon name="print" />{tr('print', lang)}</button> : <button className="button primary small-button" onClick={copy}><Icon name="copy" />{tr('copy', lang)}</button>}
      {tab === 'draft' && (copiedDraft !== null || copyError) && <p role="status" className={`copy-feedback ${copyError ? 'error-text' : 'success-text'}`}>{tr(copyError ? 'copyFailed' : copiedDraft === draft ? 'copied' : 'draftUpdated', lang)}</p>}
    </div>
    <div className={tab === 'report' ? 'report-document' : 'report-document print-only'}>
      <article className="report-page">
        <div className="report-brand"><strong>PikaSite<span> / {tr('summary', lang)}</span></strong><span className="mono">{jstDate(result.evaluatedAt, lang)} JST</span></div>
        <p className="report-kicker">{tr('reportTitle', lang)}</p><h1>{site.name[lang]}</h1><p className="report-location">{sitePlace(site,lang)} · {coordinates(centroid(site.polygon).geometry.coordinates, lang)} · {(result.areaM2 / 10000).toFixed(2)} ha</p>
        <div className="report-summary"><div><span className={`badge ${decision.verdict}`}>{decision.label}</span><strong className="report-score mono">{result.score}<small>/100</small></strong></div><div><span>{tr(result.knockouts.length ? 'blockedCapacity' : 'capacity', lang)}</span><strong className="mono">{fit.itMw.toFixed(1)} MW</strong></div><div><span>{tr('receiving', lang)}</span><strong className="mono">{fit.mva.toFixed(1)} MVA</strong></div><div><span>{tr('completeness', lang)}</span><strong className="mono">{result.completeness}%</strong></div></div>
        {capacityNote(result, lang) && <p>{capacityNote(result, lang)}</p>}
        <FiveQuestions required={decision.required} wanted={assumptions.supplyDate} result={result} items={items} records={inquiries} lang={lang} />
        <h2>{tr('unknowns', lang)}</h2><ul>{unknownMetrics.map(m => <li key={m.id}>{m.label[lang]}</li>)}</ul>
        <p className="report-small">{FACILITY_LABELS[assumptions.facilityType][lang]} · {inquiryProgress(items, inquiries, lang)}{fit.moduleCount !== undefined && ` · ${fit.moduleCount} ${lang === 'ja' ? '台' : 'modules'}`}</p>
        {hasRecordedUtilityValues(inquiries.utility) && <p className="report-small">{inquiries.utility.beforeBoundary ? BEFORE_BOUNDARY[lang] : text('電力会社回答', 'Utility reply')[lang]}: {inquiries.utility.capacityKva || '—'} kVA · {inquiries.utility.energizationDate || '—'} · {inquiries.utility.contributionYen || '—'} JPY</p>}
        {site.boundaryBasis && <p className="report-small">{site.boundaryBasis[lang]}</p>}
        {result.knockouts.length > 0 && <div className="report-hero-blocker">{result.knockouts.map((reason, i) => <p key={i}>{(reason.summary ?? reason)[lang]}</p>)}<b>{tr('scoreOverridden', lang)}</b></div>}
        {!result.ocean && (['constraint','condition'] as const).map(group=><section key={group} className="major-checklist"><h2>{(group==='constraint'?text('制約','Constraints'):text('立地条件','Site conditions'))[lang]}</h2>
          <table><thead><tr>{(lang === 'ja' ? ['項目','判定','備考'] : ['Item','Mark','Remarks']).map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{checks.filter(row=>row.group===group).map(row => <tr key={row.label}><th>{row.label}</th><td>{marks[row.mark][lang]}</td><td>{row.remarks}</td></tr>)}</tbody></table></section>)}
        <div className="report-warning-summary">{result.evidenceWarnings.map((reason, i) => <p className="report-evidence-warning" key={i}>{(reason.summary ?? reason)[lang]}</p>)}</div>
        {snapshot ? <figure className="report-map" data-site-id={site.id}><img src={snapshot} alt={tr('reportMap', lang)} /><figcaption>{!result.ocean && text('設備は参考配置です。建蔽率・容積率への適合は要確認。','Concept layout. Verify building coverage and floor area limits.')[lang]} {tr('gsiSource', lang)} · {tr('hazardSource', lang)} · © OpenStreetMap contributors</figcaption></figure> : <div className="notice warning">{tr('mapSnapshotError', lang)}</div>}
      </article>
      <article className="report-page">
        <div className="report-brand"><strong>PikaSite<span> / {tr('method', lang)}</span></strong></div>
        <h2>{tr('results', lang)}</h2>
        <table className="report-table"><thead><tr><th>{tr('results', lang)}</th><th>{tr('score', lang)}</th><th>{tr('details', lang)}</th></tr></thead><tbody>{result.categories.map(category => <tr key={category.id}><th>{(category.label ?? CATEGORY_LABELS[category.id])[lang]}<a className="report-source-ref" href={category.metrics[0]?.sourceUrl}>{category.id === 'hazards' || category.id === 'site' ? 'GSI' : category.id === 'regulation' ? 'MLIT A29' : 'OSM'}</a></th><td className="mono">{category.score}/{category.weight}</td><td>{reportMetrics(category).map(m => <span key={m.id} className={`report-metric ${m.verdict}`} data-metric-id={m.id}><b>{m.label[lang]}</b>: {(m.reportValue ?? m.value)[lang]}{m.id !== 'lots' && (m.reportValue ?? m.value)[lang] !== METRIC_VERDICTS[m.verdict][lang] && <> · {METRIC_VERDICTS[m.verdict][lang]}</>}{m.id === 'fiber' && <> · {m.formula[lang]} <FiberReply record={inquiries.fiber} lang={lang} /></>}{m.id === 'terrain' && <span> · {m.detail[lang]}</span>}<br /></span>)}</td></tr>)}</tbody></table>
        <p className="report-small scoring-note">{tr('reportScoring', lang)} {!result.ocean && routeScoring[lang]} {lang === 'ja' ? '公開空容量は発電側で、受電余力を証明しません。容量・受電時期・工事費負担金は電力会社回答で確認。' : 'Published spare capacity is generation-side, not proof of receiving capacity. Capacity, date and contribution charge require the utility reply.'}</p>
        <h2>{tr('layout', lang)} · {tr(fit.edited ? 'editedLayout' : 'generatedLayout', lang)}</h2>
        {capacityNote(result, lang)}
        <div className="report-fit-grid">{[
          [tr('hallFloorArea', lang), `${fit.floorAreaM2.toFixed(0)} m²`],
          [tr('footprint', lang), `${fit.footprintM2.toFixed(0)} m²`],
          [tr(result.knockouts.length ? 'blockedCapacity' : 'capacity', lang), `${fit.itMw.toFixed(2)} MW`],
          [tr('receiving', lang), `${fit.mva.toFixed(2)} MVA`],
          [tr('voltage', lang), fit.voltage],
          [tr('generators', lang), `${fit.generators} × ${assumptions.generatorMw} MW`],
          [tr('target', lang), assumptions.targetStated ? `${assumptions.targetMw} MW · ${fit.targetFits ? '✓' : '×'}` : text('未入力','Not stated')[lang]],
          [tr('requiredArea', lang), !assumptions.targetStated || fit.requiredAreaM2 === null ? '—' : `${(fit.requiredAreaM2 / 10000).toFixed(2)} ha`],
        ].map(([label, value]) => <div key={label}><span>{label}</span><strong className="mono">{value}</strong></div>)}</div>
        {fit.reason && <p className="report-hero-blocker">{fit.reason[lang]}</p>}
        <p className={fit.platformWarning ? 'report-evidence-warning' : 'report-small'}>{fit.platformWarning?.[lang] ?? tr('terrainAssumption', lang)}</p>
        <p className="report-small">{assumptions.facilityType === 'container' ? (() => {
          const module = assumptions.modules.find(m => m.id === assumptions.moduleId)!
          const title = [module.manufacturer, module.model || (module.manufacturer ? module.name[lang] : '')].filter(Boolean).join(' ')
          const size = `${module.lengthM} × ${module.widthM} × ${module.heightM ?? 3} m`
          return lang === 'ja' ? `${title || '汎用モジュール'} · ${fit.moduleCount ?? 0}式 × ${module.itKw}kW、配置上限 ${+fit.itMw.toFixed(3)} MW。外形 ${size}、離隔仮定 ${module.clearanceM}m、${module.cooling === 'water' ? '水冷' : '空冷'}。外寸・性能・付帯設備はメーカー確認が必要です。` : `${fit.moduleCount ?? 0} ${title || 'generic modules'} × ${module.itKw}kW, layout limit ${+fit.itMw.toFixed(3)}MW. Envelope ${size}, assumed clearance ${module.clearanceM}m, ${module.cooling} cooling. Confirm dimensions, performance and plant with supplier.`
        })() : tr('reportFitMethod', lang)}</p>
        {!result.ocean && <RouteCandidates result={result} lang={lang} external={external} />}
        <p className="report-small">{tr('emergencyUnknown', lang)}</p>
        <p className="report-small">{assumptions.coolingPlant && <b>{text('屋外冷却設備の計画','Outdoor plant plan')[lang]} · {assumptions.coolingPlant.model} × {assumptions.coolingPlant.count} · </b>}{tr('coolingUnknown', lang)}</p>
        <p className="report-small">{fit.accessWarning?.[lang] ?? tr('accessHint', lang)}</p>
        <h2>{tr('assumptions', lang)} · {priorityLabel[lang]} — {PRIORITIES[assumptions.scoringPriority ?? 'standard'][lang]}</h2>
        <div className="report-assumptions">{ASSUMPTION_FIELDS.filter(field => (field.key !== 'routeFactor' || result.ocean) && (field.key !== 'targetMw' || assumptions.targetStated) && field.key !== 'transformerMva').map(field => <div key={field.key}><span>{field.label[lang]}</span><strong className="mono">{assumptions.facilityType === 'container' && field.key === 'floors' ? 1 : assumptions.facilityType === 'container' && field.key === 'floorHeightM' ? (assumptions.modules.find(m=>m.id===assumptions.moduleId)?.heightM ?? 3) : assumptions[field.key]} {field.unit}</strong></div>)}</div>
        <p className="report-small report-plan">{tr('supplyDate', lang)}: {assumptions.supplyDate || tr('unspecified', lang)} · {tr('phasing', lang)}: {plan.summary || tr('unspecified', lang)}</p>
        {plan.shortened && <p className="report-small report-plan-appendix">{tr('fullPlanInDraft', lang)}</p>}
        <h2>{tr('dataSources', lang)}</h2><div className="report-sources">{!result.ocean && <LotSource lang={lang} />}{sources.map(source => <p key={source.url}><a href={source.url}>{source.title}</a><span className="mono"> · {source.date ? jstDate(source.date, lang) + ' JST' : text('取得日未記録', 'Retrieval date unavailable')[lang]}</span></p>)}</div>
        <p className="report-small">{tr('reportDataMethod', lang)}</p>
        <footer className="report-small">{tr('illustrative', lang)} {tr('disclaimer', lang)}</footer>
      </article>
      {!result.ocean && <SurveyDeliverable state={surveyState} assumptions={assumptions} frontage={frontage} site={site} result={result} records={inquiries} items={items} lang={lang} open={onInquiry} />}
      <article className="report-page"><UtilityFormDraft compact site={site} result={result} assumptions={assumptions} lang={lang} address={address} onReady={setFormsReady} /></article>
      <section className={`inquiry-appendix inquiry-report ${printInquiries ? 'print-inquiries' : 'no-print'}`}>
        <label className="no-print"><input type="checkbox" checked={printInquiries} onChange={event => setPrintInquiries(event.target.checked)} />{lang === 'ja' ? '照会・法規制出典の別紙も印刷（ページ追加）' : 'Print inquiry / regulatory source appendix (adds pages)'}</label>
        <h2>{INQUIRY_UI.title[lang]} · {inquiryProgress(items, inquiries, lang)}</h2><p>{INQUIRY_UI.mock[lang]}</p><p>{INQUIRY_UI.power[lang]}</p>
        {!municipal && <p>{INQUIRY_UI.generic[lang]}</p>}
        <div className="report-progress" data-testid="report-progress">
          <h3>{PROGRESS_TITLE[lang]} · {checkLine(countProgress(progress), lang)}</h3>
          {progress.some(entry => entry.stuck) && <ul>{progress.filter(entry => entry.stuck).map(entry => <li key={entry.item.id}><strong>{entry.item.topic[lang]}</strong> · {entry.item.office[lang]} — {stuckReason(entry, lang)}</li>)}</ul>}
        </div>
        <p>{lang === 'ja' ? '離隔は仮定 — 消防協議で確認' : 'Separation assumptions — confirm with fire HQ'}: {lang === 'ja' ? '蓄電池' : 'Battery'} {assumptions.batteryBuildingM}/{assumptions.batteryBoundaryM}m · {lang === 'ja' ? '燃料' : 'Fuel'} {assumptions.fuelBuildingM}/{assumptions.fuelBoundaryM}m ({lang === 'ja' ? '建物/境界' : 'building/boundary'})</p>
        {items.map(item => {
          const record = inquiries[item.id]
          return <section key={item.id}>
            <h3>{item.topic[lang]} · {item.office[lang]}</h3>
            {item.official && <OfficeContact office={item.official} lang={lang} />}
            <p><strong>{PUBLIC_PREDICTIONS[lang]}</strong> · {item.why[lang]}</p>
            <SiteRuleChecks item={item} lang={lang} expanded={printInquiries} />
            <p>{STATUS_LABELS[record?.status ?? 'not-asked'][lang]} · {record?.date || '—'} · {record?.who || '—'}{outcomeText(item.id, record)}</p>
            {(record?.nextAction || record?.dueDate) && <p>{lang === 'ja' ? '次にやること' : 'Next action'}: {record.nextAction || '—'}{record.dueDate && ` · ${lang === 'ja' ? '期日' : 'Due'} ${record.dueDate}`}</p>}
            <InquiryAnswerEvidence record={record} lang={lang} report />
            {record?.reason && <p>{lang === 'ja' ? '理由・根拠' : 'Reason'}: {record.reason}</p>}
            {record && evidenceText(record, lang) && <p>{lang === 'ja' ? '証跡' : 'Evidence'}: {evidenceText(record, lang)}</p>}
            {hasRecordedAnswer(record) && <>{(record?.answer || !record?.replies?.length) && <p>{record?.answer || '—'}</p>}{record?.gap && <p>{record.gap}</p>}</>}
          </section>
        })}
        <RegulatorySources data={municipal} lang={lang} expanded={printInquiries} />
      </section>
    </div>
    <section className="consultation-print"><h2>{draftHeading[lang]}</h2><pre>{draft}</pre></section>
    {tab === 'draft' && <div className="draft-content no-print"><div className="notice info"><Icon name="info" /><p>{tr(addressState === 'ok' ? 'locationVerified' : 'draftHint', lang)}</p></div>
      <details className="draft-input-editor"><summary>{tr('draftInputs', lang)}</summary><div className="consultation-inputs"><label>{tr('supplyDate', lang)}<input type="date" value={assumptions.supplyDate} onChange={event => onChange({ ...assumptions, supplyDate: event.target.value })} /></label><label>{tr('phasing', lang)}<textarea rows={2} placeholder={tr('phasingPlaceholder', lang)} value={assumptions.phasing} onChange={event => onChange({ ...assumptions, phasing: event.target.value })} /></label></div></details>
      <p className={`small ${addressState === 'error' ? 'error-text' : 'muted'}`} role="status">{addressState === 'loading' ? tr('reverseLoading', lang) : addressState === 'error' ? tr('reverseError', lang) : addressState === 'ok' ? address : tr('locationUnverified', lang)}</p><button className="button secondary small-button" disabled={!external || addressState === 'loading'} onClick={() => { setAddress(null); setAddressState('loading'); setLookup(value => value + 1) }}>{tr('lookupLocation', lang)}</button>{!external && <p className="small">{tr('bundledOnly', lang)}</p>}<DraftEditor lang={lang} draft={draft} generated={generated} edited={edited} facts={facts} save={saveDraft} />
      <DraftMail key={site.id + lang} site={site} lang={lang} item={items.find(item => item.id === 'utility')} draft={draft} record={recipient =>
        updateInquiry('utility',addEvent({...(inquiries.utility ?? emptyRecord()),status:'asked',date:jstDate(new Date().toISOString()),sentRecipient:recipient},'email',recipient,new Date().toISOString()))} /></div>}
  </Modal>
}
