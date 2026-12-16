import { chooseModule, designs, productFor, products } from '../engine/catalog'
import { text, type Assumptions, type Lang } from '../types'

export function Catalog({a,lang,change}:{a:Assumptions;lang:Lang;change:(a:Assumptions)=>void}) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  if(a.facilityType!=='container'){
    const design=designs.find(d=>d.type===a.facilityType)!
    return <div className="vendor-note">
      <strong>{t('参考設計','Reference design')} · {design.label}</strong>
      <span>{design.mw} MW · {design.description[lang]}</span>
      <small>{t('建物形状は敷地に応じた概算です。','Building geometry is site-specific and indicative.')}</small>
      <div><a href={design.url} target="_blank" rel="noreferrer">{t('設計資料','Design brief')} ↗</a>
      <button type="button" data-testid="use-design" onClick={()=>change({...a,designId:design.id, coolingType:'water',targetMw:design.mw,targetStated:true})}>{t('目標容量と水冷を適用','Apply target and water cooling')}</button></div>
    </div>
  }
  const spec=a.modules.find(m=>m.id===a.moduleId)
  const product=productFor(spec)
  return <>
    <label>{t('モジュール製品・仕様','Module product and specification')}
      <select data-testid="product-catalog" value={a.moduleId} onChange={e=>change(chooseModule(a,e.target.value))}>
        {a.modules.filter(m=>!products.some(p=>p.id===m.id)).map(m=><option key={m.id} value={m.id}>{m.name[lang]}</option>)}
        {products.map(p=><option key={p.id} value={p.id}>{lang==='en'&&p.id.startsWith('hitachi')?'Hitachi Systems':p.manufacturer} · {p.name[lang]} · {p.itKw} kW</option>)}
      </select>
    </label>
    {product && <div className="vendor-note">
      <strong>{product.lengthM} × {product.widthM} × {product.heightM} m · {product.racks} {t('ラック/式','racks/unit')}</strong>
      <span>{product.note[lang]}</span>
      <span>{t('離隔は仮定。付帯設備は別途概算。','Clearance assumed. Plant estimated separately.')}</span>
      <a href={product.url} target="_blank" rel="noreferrer">{t('メーカー資料','Manufacturer data')} ↗</a>
    </div>}
  </>
}
