import { addressRegion, sitePlace } from './addressLots'
import { municipality } from './inquiryState'
import { text, type Lang, type Site } from '../types'

type Directory = {
  /** Prefecture code order, 01 to 47. */
  prefectures: [string,string][]
  /** Five-digit municipality codes or a four-digit group of city wards. */
  utilities: [string,string,string,string][]
}

export function waterDirectory(site:Site, directory?:Directory) {
  const code=site.municipalityCode
  const address=addressRegion(sitePlace(site,'ja'))
  const pref=code ? Number(code.slice(0,2))-1 : directory?.prefectures.findIndex(([name])=>name===address?.prefecture) ?? -1
  const entry=directory?.prefectures[pref]
  const utility=directory?.utilities.find(([id,city])=>code ? /^\d{5}$/.test(code) && code.startsWith(id)
    : id.slice(0,2)===String(pref+1).padStart(2,'0') && (address?.municipality===city || city.endsWith('市') && address?.municipality.startsWith(city)))
  return {
    label:entry?.[0] ?? '',
    url:'https://www.j-lis.go.jp/spd/map-search/'+(entry?.[1] ?? 'cms_1069.html'),
    utility:utility && [utility[1]+' · '+utility[2],utility[3]],
  }
}

/** Links are lookup procedures, never evidence that a main exists at the parcel. */
export function waterDesk(site:Site,lang:Lang):{note:string;links:string[][];suppliers?:string[]} {
  const t=(ja:string,en:string)=>text(ja,en)[lang]
  const code=site.municipalityCode
  const city=municipality(site).ja
  const match=(id:string,name:string)=>code?code===id:city===name
  const chiba=[t('千葉県営水道の管路情報','Chiba prefectural mains viewer'),'https://www.pref.chiba.lg.jp/suidou/kyuusui/etsuran.html']
  if(match('12231','印西市')) return {
    suppliers:['印西市営水道','千葉県営水道','長門川水道企業団'],
    note:t('印西市営・千葉県営・長門川水道企業団の給水区域を先に確認してください。県営の管路閲覧は対象区域のみ、平日9〜17時（年末年始を除く）です。',
      'Confirm the supplier first. Inzai, Chiba Prefecture and Nagatogawa serve different areas. The prefectural viewer is limited to its own area, weekdays 9–17 excluding holidays.'),
    links:[[t('印西市の給水区域と事業者','Inzai water service areas'),'https://www.city.inzai.lg.jp/0000000913.html'],chiba],
  }
  if(match('36404','板野町')||!code && city==='板野郡板野町') return {
    note:t('板野町水道課（088-672-6004）に、台帳の閲覧方法と必要書類を確認してください。','Ask Itano Water Division (088-672-6004) about viewing procedures and documents.'),
    links:[[t('板野町 水道課','Itano Water Division'),'https://www.town.itano.tokushima.jp/add/add.html']],
  }
  if(match('01206','釧路市')) return {
    note:t('給排水台帳等の閲覧申込みが必要です。地域ごとの窓口と複写時の委任状を確認してください。','Apply to view the ledger. Check the local desk and owner authorization for copies.'),
    links:[[t('釧路市 給排水台帳等閲覧申込書','Kushiro ledger application'),'https://www.city.kushiro.lg.jp/kurashi/shinseisho/1007230/1007231/1007235.html']],
  }
  if(match('39201','高知市')) return {
    note:t('市の上下水道局に配水管の確認窓口と必要書類を確認してください。','Check the viewing procedure with Kochi Waterworks.'),
    links:[[t('高知市 上下水道局','Kochi Waterworks'),'https://www.city.kochi.kochi.jp/soshiki/10-2.html']],
  }
  if(code ? code.startsWith('12') : sitePlace(site,'ja').startsWith('千葉県')) return {
    note:t('給水区域から事業者を確認してください。県営の管路情報は県営区域に限ります。','Identify the supplier first. The prefectural viewer only covers its own service area.'),
    links:[[t('千葉県内の水道事業者','Chiba service areas'),'https://www.pref.chiba.lg.jp/suisei/shichouson-ichiran.html'],chiba],
  }
  if(code ? code.startsWith('13') : site.id==='tama' || sitePlace(site,'ja').startsWith('東京都')) return {
    note:t('都営区域か確認し、電子閲覧の利用者登録と窓口での本人確認の条件を確認してください。','Check metropolitan coverage, registration and identification requirements.'),
    links:[[t('東京都 水道管管理図の閲覧','Tokyo mains viewer FAQ'),'https://www.waterworks.metro.tokyo.lg.jp/jigyosha/etsuran/etsuranfaq']],
  }
  return {note:t('給水区域と事業者を確認し、公式サイトで「水道管路図」「配管図」「台帳閲覧」を探してください。','Check the service area and supplier, then look for a mains map or ledger on the official site.'),links:[]}
}
