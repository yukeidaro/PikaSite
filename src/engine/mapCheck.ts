import { text, type Lang, type MapCheck, type Site, type WaterCheck } from '../types'

/** Never export a parcel name, registry fields or other feature properties with the drawing. */
export function boundaryGeoJson(site: Site) {
  return JSON.stringify({type:'FeatureCollection',features:[{
    type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:site.polygon.geometry.coordinates},
  }]})
}

export function eadasLink(source:string) {
  try {
    const url=new URL(source)
    if (url.origin==='https://eadas.env.go.jp' && url.pathname.startsWith('/eiadb/') && !url.username && !url.password) return url.href
  } catch { /* Empty or incomplete while editing. */ }
}

export const connectionLabels = {
  '':text('未確認','Unknown'),yes:text('可','Possible'),no:text('不可','Unavailable'),conditional:text('条件付き','Conditional'),
}

export function waterQuestion(w:WaterCheck, lang:Lang) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  if (!w.supplier.trim()) return t('この地点の給水事業者と、水道本管の位置・口径を確認できる台帳の閲覧先を教えていただけますか。',
    'Which supplier serves this location and where can I check the water main location and diameter?')
  const fields=[
    !w.main && t('本管の有無','presence of a main'),
    w.main!=='no' && !w.position.trim() && t('本管の位置','main location'),
    w.main!=='no' && !w.diameter && t('口径（mm）','diameter (mm)'),
    !w.connection && t('引き込みの可否','connection feasibility'),
  ].filter(Boolean).join(t('・',', '))
  return fields && t('前面道路の水道について、'+fields+'を確認する方法をご教示いただけますか。','How can we verify the following for the frontage road water supply? '+fields+'.')
}

export function mapCheckNote(check:MapCheck,lang:Lang) {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const w=check.water
  return [
    w?t('水道台帳の照合メモ','Water ledger notes'):t('EADAS 目視照合','EADAS visual check'),check.date,
    w?.supplier, w?.main && (w.main==='yes'?t('本管あり','Main present'):t('本管なし','No main')),
    w?.position, w?.diameter && w.diameter+' mm',
    w?.connection && t('引込','Connection ')+connectionLabels[w.connection][lang],
    check.memo,check.source,
  ].filter(Boolean).join(' · ')
}
