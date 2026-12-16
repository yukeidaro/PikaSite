import { FACILITY_MIN_HA } from '../config'
import { text, type Assumptions, type FacilityType, type ModuleSpec } from '../types'

// Public product limits are screening inputs. Installation clearances remain planning assumptions.
const hitachi = 'https://www.hitachi-systems.com/news/2025/20250508.html'
const huawei = 'https://digitalpower.huawei.com/en/data-center-facility/fusiondc1000a'
const vertiv = 'https://www.vertiv.com/49aa7f/globalassets/products/critical-power/integrated-solutions/smartmod-max/smartmod-max-brochure.pdf#page=6'
type Product = ModuleSpec & { url: string; racks: number; note: ReturnType<typeof text> }
const hitachiNote = text('公表値は公称長・連棟数・IT負荷・ラック数・冷却方式。外寸は仮定。型番非公表。','Nominal length, bays, IT, racks and cooling published. Dimensions assumed. No SKU listed.')
export const products: Product[] = [
  ...([
    ['ai','高負荷サーバーモデル','AI server',40,2,800,20,'water'],
    ['server','サーバールームモデル','Server room',36,2,100,8,'air'],
    ['edge','エッジコンピューティングモデル','Edge computing',20,1,25,4,'air'],
  ] as const).map(([id,ja,en,feet,bays,itKw,racks,cooling])=>({
    id:'hitachi-'+id, manufacturer:'日立システムズ', name:text(ja,en), lengthM:+(feet*.3048).toFixed(3),
    widthM:2.5*bays, heightM:3, itKw, racks, clearanceM:3, cooling, url:hitachi, note:hitachiNote,
  })),
  ...(['IT-N+X-380V','IT-2N-380V-Tier III'] as const).map((model,i)=>({
    id:i?'fusion-2n':'fusion-nx',manufacturer:'Huawei', model:'FusionDC1000A '+model,
    name:text('FusionDC1000A '+model,'FusionDC1000A '+model),lengthM:12.192,widthM:2.438,heightM:2.896,
    itKw:54,racks:i?6:8,clearanceM:3,cooling:'air' as const,url:huawei,
    note:text('最大IT/CT負荷。列間直膨式。国内の電源条件は要確認。','Maximum IT/CT load. In-row DX. Verify local electrical requirements.'),
  })),
  {id:'smartmod-dx',manufacturer:'Vertiv',model:'SmartMod Max DX',name:text('SmartMod Max DX（小規模・2連）','SmartMod Max DX (prefab pair)'),
    lengthM:15.85,widthM:5.81,heightM:3.33,itKw:200,racks:26,clearanceM:3,cooling:'air',url:vertiv,
    note:text('北米仕様・直膨式。52ft輸送時長さと最大値を用いた仮配置。国内適用は要確認。','North American DX version. Uses 52 ft shipping length and upper limits. Verify configuration and region.') },
]
export const designs = [
  {id:'rd100',type:'small',label:'Schneider Electric · RD100',mw:3.818,url:'https://www.se.com/us/en/download/document/RD100DSR0_EN/',description:text('冷水・液冷と空冷の併用','Chilled water, liquid and air cooling')},
  {id:'rd113',type:'campus',label:'Schneider Electric · RD113',mw:10.4,url:'https://www.se.com/us/en/download/document/RD113DS/',description:text('冷水・液冷、10.4～11.4 MWの下限','Chilled water and liquid cooling, lower end of 10.4–11.4 MW')},
]
export function chooseModule(a:Assumptions,id:string):Assumptions {
  const product=products.find(p=>p.id===id)
  if (!product) return {...a,moduleId:id}
  const {name,manufacturer,model,lengthM,widthM,heightM,itKw,clearanceM,cooling}=product
  return {...a,moduleId:id,modules:[...a.modules.filter(m=>m.id!==id),{id,name,manufacturer,model,lengthM,widthM,heightM,itKw,clearanceM,cooling}]}
}
export function productFor(m?:ModuleSpec) {
  return products.find(p=>m && (['id','manufacturer','model','lengthM','widthM','heightM','itKw','cooling','clearanceM'] as const).every(k=>m[k]===p[k]))
}

export function switchFacility(a:Assumptions,type:FacilityType):Assumptions {
  return {...a,facilityType:type,designId:undefined,coolingPlant:undefined,minAreaHa:FACILITY_MIN_HA[type],
    targetMw:a.targetStated?a.targetMw:type==='campus'?30:type==='small'?3:1}
}
