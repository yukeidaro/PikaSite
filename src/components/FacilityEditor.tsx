import { Catalog } from './Catalog'
import { productFor, switchFacility } from '../engine/catalog'
import { capacityNote } from '../engine/project'
import type { Assumptions, Evaluation, FacilityType, Lang, ModuleSpec } from '../types'
import { text } from '../types'
import { FACILITY_LABELS } from '../config'
import { CONTAINER_PRESETS, containerPlan, heavyNote, revenueBasis, type ContainerPreset } from '../engine/containerPlan'

export function FacilityEditor({ values, result, onChange, onIdentity, lang }: { onIdentity: (values: Assumptions) => void; values: Assumptions; result: Evaluation | null; onChange: (values: Assumptions) => void; lang: Lang }) {
  const module = values.modules.find(m => m.id === values.moduleId)!
  const product = productFor(module)
  const updateModule = (patch: Partial<ModuleSpec>, apply = onChange) => {
    const id = product ? product.id + '-custom-' + crypto.randomUUID() : module.id
    const next = {...module, id, ...patch}
    apply({...values, moduleId:id, modules:product ? [...values.modules,next] : values.modules.map(m=>m.id===id ? next : m)})
  }
  return <section className="facility-editor">
    <label>{text('施設タイプ', 'Facility type')[lang]}<select data-testid="facility-type" value={values.facilityType} onChange={event => {
      const type = event.target.value as FacilityType
      onChange(switchFacility(values,type))
    }}>{Object.entries(FACILITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label[lang]}</option>)}</select></label>
    <p className="small">{text('最小敷地面積（スクリーニング仮定、編集可）：', 'Minimum site area (editable screening assumption): ')[lang]}{values.minAreaHa}ha · {text('キャンパス0.5 / 小規模0.1 / コンテナ0.05ha。小規模はIT上限5MWの仮定。', 'Campus 0.5 / small 0.1 / container 0.05ha. Small mode assumes a 5MW IT ceiling.')[lang]}</p>
    {values.facilityType !== 'container' && <label>{text('冷却方式', 'Cooling type')[lang]}<select value={values.coolingType} onChange={event => onChange({ ...values, designId:undefined, coolingPlant:undefined, coolingType: event.target.value as Assumptions['coolingType'] })}><option value="air">{text('空冷', 'Air cooled')[lang]}</option><option value="water">{text('水冷', 'Water cooled')[lang]}</option></select></label>}
    <Catalog a={values} lang={lang} change={onChange}/>
    {values.facilityType === 'container' && <>
      {capacityNote(result, lang) && <p className="capacity-note">{capacityNote(result, lang)}</p>}
      <p className="capacity-bottleneck" data-testid="module-count">{result?.fit.moduleCount ?? '—'} {text('台が設備一式と収まる', 'modules fit with the plant')[lang]} · {result?.fit.itMw.toFixed(2) ?? '—'} MW</p>
      {result && (() => {
        const plan = containerPlan(values, result.fit)
        const kw = (n: number) => Math.round(n).toLocaleString(lang) + ' kW'
        return <dl className="container-plan" data-testid="container-plan">
          <div><dt>{text('置ける台数', 'Modules placed')[lang]}</dt><dd data-testid="plan-count">{plan.count} {text('台', '')[lang]}</dd></div>
          <div><dt>{text('合計IT負荷', 'Total IT load')[lang]}</dt><dd data-testid="plan-it">{kw(plan.itKw)}</dd></div>
          <div><dt>{text('必要な受電（PUE込み）', 'Receiving power incl. PUE')[lang]}</dt><dd data-testid="plan-receiving">{kw(plan.receivingKw)}<small> = IT × PUE {values.pue}</small></dd></div>
          <div><dt>{text('重量・基礎', 'Weight and foundation')[lang]}</dt><dd data-testid="plan-foundation" className={plan.heavy ? 'heavy' : undefined}>{plan.totalWeightT !== undefined && <>{text(`合計 ${Math.round(plan.totalWeightT).toLocaleString(lang)} t`, `Total ${Math.round(plan.totalWeightT).toLocaleString(lang)} t`)[lang]}{plan.bearingTPerM2 !== undefined && ` · ${plan.bearingTPerM2.toFixed(2)} t/m²`}<br /></>}{heavyNote(plan, lang)}</dd></div>
          <div><dt>{text('概算収益（年）', 'Indicative revenue (year)')[lang]}</dt><dd data-testid="plan-revenue">{plan.revenueYenYear !== undefined ? text(`約 ${(plan.revenueYenYear / 1e8).toFixed(2)} 億円`, `About JPY ${(plan.revenueYenYear / 1e6).toFixed(0)}M`)[lang] : text('単価を入れると出ます', 'Enter a rent to see this')[lang]}
            <label className="rent-input">{text('単価（円/kW・月）', 'Rent (JPY per kW per month)')[lang]}<input type="number" min="0" step="any" data-testid="plan-rent" value={values.rentYenPerKwMonth ?? ''} onChange={event => { if (!event.target.value) onChange({ ...values, rentYenPerKwMonth: undefined }); else if (event.currentTarget.validity.valid) onChange({ ...values, rentYenPerKwMonth: event.currentTarget.valueAsNumber }) }} /></label>
            <small>{revenueBasis[lang]}</small></dd></div>
        </dl>
      })()}
      {product ? <button type="button" className="button secondary" onClick={()=>updateModule({name:text(product.name.ja+'（編集用）',product.name.en+' (custom)')},onIdentity)}>{text('複製して仕様を編集','Customize a copy')[lang]}</button> : <>
      <div className="module-identity">{(['manufacturer','model'] as const).map(key => <label key={key}>
        {(key === 'manufacturer' ? text('メーカー（任意）','Manufacturer (optional)') : text('型番（任意）','Model (optional)'))[lang]}
        <input data-testid={'module-'+key} maxLength={100} placeholder={text('未選定','Unspecified')[lang]} value={module[key] ?? ''} onChange={event => updateModule({ [key]: event.target.value }, onIdentity)} />
      </label>)}</div>
      <p className="notice warning small">{text('初期値は汎用の設計仮定です。メーカー名・型番の入力だけでは寸法や性能は変わりません。仕様書に合わせて編集してください。', 'GENERIC design assumptions. Entering a manufacturer or model does not change dimensions or performance. Check the vendor specifications.')[lang]}</p>
      <details><summary>{text('モジュール仕様を編集', 'Edit module specifications')[lang]}</summary>
        <label>{text('名称', 'Name')[lang]}<input value={module.name[lang]} onChange={event => updateModule({ name: text(event.target.value, event.target.value) })} /></label>
        <div className="container-presets" role="group" aria-label={text('コンテナの外寸（初期値）', 'Container size presets')[lang]}>{(Object.keys(CONTAINER_PRESETS) as ContainerPreset[]).map(size => <button type="button" key={size} data-testid={'preset-'+size}
          aria-pressed={module.lengthM === CONTAINER_PRESETS[size].lengthM && module.widthM === CONTAINER_PRESETS[size].widthM}
          onClick={() => updateModule({ ...CONTAINER_PRESETS[size] })}>{size}</button>)}<small>{text('ISO規格の外寸。仕様書の値に置き換えてください。', 'ISO outside sizes. Replace with the vendor sheet.')[lang]}</small></div>
        {([
          ['lengthM', text('長さ (m)', 'Length (m)'), .5, 100],
          ['widthM', text('幅 (m)', 'Width (m)'), .5, 100],
          ['heightM', text('高さ (m)', 'Height (m)'), .5, 30],
          ['itKw', text('IT容量 / 台 (kW)', 'IT rating / module (kW)'), 1, 10000],
          ['clearanceM', text('周囲の離隔・通路幅 (m)', 'Clearance and aisle around module (m)'), 0, 50],
        ] as const).map(([key, label, min, max]) => <label key={key}>{label[lang]}<input type="number" min={min} max={max} step="any" required defaultValue={module[key] ?? 3} key={`${module.id}-${key}-${module[key]}`} data-testid={'module-'+key} onChange={event => { if (event.currentTarget.validity.valid) updateModule({ [key]: event.currentTarget.valueAsNumber }) }} /></label>)}
        <label>{text('重量 / 台 (t、任意)', 'Weight per module (t, optional)')[lang]}<input type="number" min="0.1" max="1000" step="any" data-testid="module-weightT" value={module.weightT ?? ''} onChange={event => { if (!event.target.value) updateModule({ weightT: undefined }); else if (event.currentTarget.validity.valid) updateModule({ weightT: event.currentTarget.valueAsNumber }) }} /></label>
        <label>{text('冷却方式', 'Cooling type')[lang]}<select value={module.cooling} onChange={event => updateModule({ cooling: event.target.value as ModuleSpec['cooling'] })}><option value="air">{text('空冷', 'Air cooled')[lang]}</option><option value="water">{text('水冷', 'Water cooled')[lang]}</option></select></label>
      </details></>}
      <p className="small">{text('外周保守通路は構内道路幅の半分以上・指定離隔以上の仮定。消防車両の動線は未検証。', 'Perimeter service lanes assume half the internal road width or required clearance, whichever is larger. Fire-vehicle access is unverified.')[lang]}</p>
    </>}
    <details><summary>{text('消防・造成協議の数量（未入力は不明）', 'Fire / earthwork quantities (empty means unknown)')[lang]}</summary>{([
      ['batteryKwh', text('蓄電池容量 (kWh)', 'Battery capacity (kWh)')],
      ['fuelLitres', text('燃料量 (L)', 'Fuel volume (L)')],
      ['cutHeightM', text('計画切土高さ (m)', 'Planned cut height (m)')],
      ['fillHeightM', text('計画盛土高さ (m)', 'Planned fill height (m)')],
    ] as const).map(([key, label]) => <label key={key}>{label[lang]}<input type="number" min="0" step="any" value={values[key] ?? ''} onChange={event => { if (!event.target.value) onChange({ ...values, [key]: undefined }); else if (event.currentTarget.validity.valid) onChange({ ...values, [key]: event.currentTarget.valueAsNumber }) }} /></label>)}</details>
  </section>
}
