import { text, type Assumptions, type Evaluation, type Lang } from '../types'
import { coolingFor } from './campusModel'
import { plantLayout, type Plant } from './plant'

export function PlantEditor({a,result,lang,change}:{a:Assumptions;result:Evaluation;lang:Lang;change:(a:Assumptions)=>void}) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const model=a.coolingPlant?.model ?? coolingFor(a) ?? 'air'
  const {spec,count,max}=plantLayout(result,model,a.coolingPlant?.count)
  const update=(model:Plant['model'],quantity:number)=>{
    const limit=plantLayout(result,model).max
    if(!limit) return
    change({...a,coolingPlant:{model,count:Math.min(limit,Math.max(1,quantity))}})
  }
  return <div className="plant-editor" data-testid="plant-editor">
    <label>{t('屋外冷却設備・全区画','Outdoor plant · all yards')}
      <select value={model} onChange={e=>update(e.target.value as Plant['model'],count)}>
        {(['water','air','30RB060','30RB120'] as const).map(id=>{
          const fits=plantLayout(result,id).max>0
          return <option key={id} value={id} disabled={!fits}>
            {id==='water'?t('冷却塔（汎用）','Cooling tower (generic)'):id==='air'?t('空冷機（汎用）','Air cooler (generic)'):'Carrier '+id+' · '+t('空冷チラー','Air-cooled chiller')}{!fits && t('・面積不足',' · no space')}
          </option>
        })}
      </select>
    </label>
    <div className="plant-step"><button aria-label={t('冷却設備を減らす','Remove cooling unit')} disabled={count<=1} onClick={()=>update(model,count-1)}>−</button>
      <strong aria-live="polite">{count} {t('台','units')} <small>/ {t('上限','max')} {max}</small></strong>
      <button aria-label={t('冷却設備を追加','Add cooling unit')} disabled={count>=max} onClick={()=>update(model,count+1)}>＋</button></div>
    {a.coolingPlant && count<a.coolingPlant.count && <strong role="alert">{t('配置可能な台数のみ表示中','Only units that fit are shown')}</strong>}
    {spec && <><span>{spec.length} × {spec.width} × {spec.height} m · {t('離隔仮定 各面1.83 m','1.83 m assumed on each side')}</span>
      <span>DXF {spec.files.map((file,i)=><a target="_blank" rel="noreferrer" key={file} href={'https://brandportal.carrier.com/m/'+file+'/original/'+model+'-'+['P','F','RE'][i]+'.zip'}>{[t('平面','Plan'),t('正面','Front'),t('右側面','Right')][i]} ↗ </a>)}</span></>}
    <small>{t('外観は模式図。冷却能力・冗長性は未検証。台数は配置検討用です。','Schematic exterior. Quantities for footprint study only. Cooling performance and redundancy unverified.')}</small>
  </div>
}
