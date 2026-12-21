import { capacityNote } from '../engine/project'
import { OCEAN_WEIGHTS, OCEAN_CATEGORY_LABELS } from '../engine/ocean'
import { useEffect, useState } from 'react'
import { ASSUMPTION_FIELDS, DEFAULTS, PRIORITIES, priorityLabel, scoringWeights } from '../config'
import type { NumericAssumption } from '../config'
import { text } from '../types'
import type { Assumptions, Evaluation, Lang } from '../types'
import { CATEGORY_LABELS, tr } from '../i18n'
import { Icon, Modal } from './ui'

function NumberField({ field, value, onChange, onClear, lang }: { field: typeof ASSUMPTION_FIELDS[number]; value: number | undefined; onChange: (value: number) => void; onClear?: () => void; lang: Lang }) {
  const [draft, setDraft] = useState(String(value ?? ''))
  const [valid, setValid] = useState(true)
  useEffect(() => { setDraft(String(value ?? '')); setValid(true) }, [value])
  return <label className="assumption-field">
    <span className="field-label">{field.label[lang]}</span>
    <div className="number-input"><input type="number" data-testid={`assumption-${field.key}`} value={draft} min={field.min} max={field.max} step={field.step} required={!onClear} aria-invalid={!valid} onChange={event => {
      setDraft(event.target.value)
      if (!event.target.value && onClear && !event.currentTarget.validity.badInput) { setValid(true); onClear(); return }
      const isValid = event.currentTarget.validity.valid && Number.isFinite(event.currentTarget.valueAsNumber)
      setValid(isValid)
      if (isValid) onChange(event.currentTarget.valueAsNumber)
    }} /><span>{field.unit}</span></div>
    {!valid && <span className="field-error" role="alert">{tr('notApplied', lang)}{field.min}–{field.max} ({tr('step', lang)} {field.step})</span>}
    <span className="field-basis" title={field.basis[lang]}>{field.basis[lang]}</span><span className="default-value">{tr('defaultValue', lang)}: <span className="mono">{DEFAULTS[field.key]} {field.unit}</span></span>
  </label>
}

export function AssumptionsEditor({ values, result, onChange, onClose, lang }: { values: Assumptions; result: Evaluation | null; onChange: (values: Assumptions) => void; onClose: () => void; lang: Lang }) {
  const [previous, setPrevious] = useState<{ itMw: number; rackPotentialMw: number } | null>(null)
  const [resetRevision, setResetRevision] = useState(0)
  const update = (key: NumericAssumption, value: number) => {
    if (result) setPrevious({ itMw: result.fit.itMw, rackPotentialMw: result.fit.rackPotentialMw })
    onChange({ ...values, [key]: value, ...(key === 'targetMw' ? { targetStated: true } : {}) })
  }
  const priority: NumericAssumption[] = ['rackKw', 'floors', 'pue', 'coverage']
  const electrical: NumericAssumption[] = ['powerFactor', 'generatorMw', 'transformerMva', 'routeFactor', 'generatorAreaM2', 'transformerAreaM2', 'switchgearM2PerMw', 'coolingM2PerMw', 'substationHeightM', 'generatorHeightM', 'coolingHeightM']
  const site: NumericAssumption[] = ['setbackM', 'minAreaHa', 'maxPowerKm', 'faultRadiusKm', 'roadWidthM', 'targetMw', 'roadSurfaceM']
  const groups = [
    { title: 'rackBuilding' as const, keys: [...priority, ...ASSUMPTION_FIELDS.map(f => f.key).filter(key => ![...priority, ...electrical, ...site].includes(key))] },
    { title: 'electricalCooling' as const, keys: electrical },
    { title: 'siteConstraints' as const, keys: site.filter(k => k !== "targetMw") },
  ]
  return <Modal title={tr('assumptions', lang)} lang={lang} onClose={onClose} className="assumptions-dialog">
    <div className="dialog-content"><p className="assumptions-intro">{tr('assumptionsHint', lang)}</p>
      <section className="assumptions-group"><h3>{text("まず決めること","Decide first")[lang]}</h3><NumberField field={ASSUMPTION_FIELDS.find(f => f.key === "targetMw")!} value={values.targetStated ? values.targetMw : undefined} onClear={() => onChange({...values,targetStated:false})} onChange={v => update("targetMw", v)} lang={lang}/></section>
      <section className="assumptions-group"><label>{priorityLabel[lang]} <select value={values.scoringPriority ?? 'standard'} onChange={event => onChange({ ...values, scoringPriority: event.target.value as keyof typeof PRIORITIES })}>{Object.entries(PRIORITIES).map(([key,label]) => <option key={key} value={key}>{label[lang]}</option>)}</select></label>
        <p>{Object.entries(scoringWeights(values.scoringPriority, result?.ocean ? OCEAN_WEIGHTS : undefined)).map(([key,weight]) => (result?.ocean ? OCEAN_CATEGORY_LABELS : CATEGORY_LABELS)[key as keyof typeof CATEGORY_LABELS][lang]+' '+weight+'%').join(' · ')}</p>
        <small>{lang === 'ja' ? '重みは開発事業者とエンドユーザーの優先順位によります。' : 'Weights depend on the priorities of the developer and end user.'}</small></section>
      {result && <section className="density-demo" data-testid="density-demo"><h3>{tr('scenarioDemo', lang)}</h3>
        <p>{tr('densityStart', lang)}</p>
        {capacityNote(result, lang) && <p className="capacity-note">{capacityNote(result, lang)}</p>}
        <div className="scenario-values"><strong className="mono" data-testid="scenario-mw">{tr('liveCapacity', lang)}: {previous === null ? '' : `${previous.itMw.toFixed(1)} → `}{result.fit.itMw.toFixed(1)} MW</strong>
          <strong className="mono" data-testid="scenario-rack-mw">{tr('rackPotential', lang)}: {previous === null ? '' : `${previous.rackPotentialMw.toFixed(1)} → `}{result.fit.rackPotentialMw.toFixed(1)} MW</strong></div>
        <div className="rack-presets">{([1, 10] as const).map(kw => <button key={kw} className="button primary small-button" disabled={values.rackKw === kw} onClick={() => update('rackKw', kw)}>{tr(kw === 1 ? 'lowDensity' : 'highDensity', lang)}</button>)}</div>
        <details><summary>{tr(result.fit.itMw < result.fit.rackPotentialMw - .01 ? 'plantLimitShort' : 'rackLimitShort', lang)}</summary><p>{tr('scenarioHelp', lang)}</p><p>{tr(result.fit.itMw < result.fit.rackPotentialMw - .01 ? 'plantBottleneck' : 'rackLimited', lang)}</p>
          {result.fit.itMw < result.fit.rackPotentialMw - .01 && <p>{tr('plantLever', lang)}</p>}</details>
      </section>}
      {result && result.fit.itMw < result.fit.rackPotentialMw - .01 && <p className="capacity-bottleneck" data-testid="density-no-change">{tr('densityNoChange', lang)}</p>}
      <div className="rack-presets"><span>{tr('rackScenario', lang)}</span>{[10, 30, 60].map(kw => <button key={kw} className={`button small-button ${values.rackKw === kw ? 'primary' : 'secondary'}`} onClick={() => update('rackKw', kw)}>{kw === 10 ? tr('standardRack', lang) : 'AI'} · {kw} kW</button>)}</div>
      {groups.map(group => <section className="assumptions-group" key={group.title}><h3>{tr(group.title, lang)}</h3><div className="assumptions-grid">{group.keys.filter(key => key === 'faultRadiusKm' ? !result?.ocean : key !== 'routeFactor' || result?.ocean).map(key => {
        const field = ASSUMPTION_FIELDS.find(field => field.key === key)!
        return <NumberField key={`${key}-${resetRevision}`} field={field} value={values[key]} onChange={value => update(key, value)} lang={lang} />
      })}</div></section>)}
      <p className="small muted">{tr('officialCoverage', lang)}</p>
      <div className="consultation-inputs"><label>{tr('supplyDate', lang)}<input type="date" value={values.supplyDate} onChange={event => onChange({ ...values, supplyDate: event.target.value })} /></label><label>{tr('phasing', lang)}<textarea rows={2} placeholder={tr('phasingPlaceholder', lang)} value={values.phasing} onChange={event => onChange({ ...values, phasing: event.target.value })} /></label></div>
    </div>
    <div className="dialog-footer"><button className="text-button" onClick={() => { setResetRevision(value => value + 1); setPrevious(null); onChange({ ...DEFAULTS }) }}>{tr('resetAssumptions', lang)}</button><button className="button primary" onClick={onClose}><Icon name="check" />{tr('close', lang)}</button></div>
  </Modal>
}
