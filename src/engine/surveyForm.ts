import { jstDate } from '../format'
import { text, type Evaluation, type Lang } from '../types'
import { surveyReferences, usesPublicData, type SurveyRow } from './deliverable'

export const sheetColumns = [
  text('№','No.'), text('調査項目','Survey item'), text('該当','Applies'), text('調査結果','Result'),
  text('根拠法令・条項','Governing law'), text('確認先（部署・担当者・電話）','Office, contact and phone'),
  text('取得日／回答日','Retrieved / replied'), text('確認方法','Method'), text('備考','Notes'),
]
const laws = [
  text('都市計画法','City Planning Act'), text('都市計画法','City Planning Act'),
  text('農地法・農振法','Agricultural Land Act / Agricultural Promotion Areas Act'), text('森林法','Forest Act'),
  text('特定都市河川浸水被害対策法','Specified Urban River Inundation Countermeasures Act'),
  text('宅地造成及び特定盛土等規制法','Act on Regulation of Residential Land Development and Specified Embankments'),
  text('文化財保護法93条','Cultural Properties Protection Act, Article 93'), undefined,
  text('建築基準法','Building Standards Act'), text('建築基準法','Building Standards Act'),
  text('水防法・土砂災害防止法・津波防災地域づくり法','Flood Control Act / Sediment Disaster Prevention Act / Tsunami Disaster Resilience Act'),
]
export function procedureRows(rows: SurveyRow[], result:Evaluation) {
  const hazards = result.categories.find(c=>c.id === 'hazards')?.metrics ?? []
  const mappedHazard = hazards.some(m=>['flood','surge','tsunami','debris','steep','landslip'].includes(m.id)
    && m.knownFraction && ['caution','fail'].includes(m.knownVerdict ?? m.verdict))
  return rows.filter(r=>{
    if (r.status === 'answered') {
      // A reply takes precedence over a map hint. Only count an explicit requirement.
      return r.value.split(/[。.!?！？\n]/).some(sentence=>
        !/不要|必要(?:は|が)?(?:ない|ありません)|必要では|必要か|not required|no (?:permit|application)/i.test(sentence)
        && /(?:届出|許可|申請|手続き?)(?:が|は)?必要(?:です|になります|$)|(?:permit|application) (?:is )?required/i.test(sentence.trim()))
    }
    return r.no === 3 && result.farmland?.state === 'detected' || r.no === 11 && mappedHazard
  })
}

export function sheetCellKey(row:number,column:number) {
  return `row.${row}.${column}`
}

/**
 * A hand edit applies while the sheet still shows the value it replaced. When a newer reply changes that value
 * (another office, a later date), the reply wins and the edit is set aside. Edits saved before this rule kept no
 * replaced value and still apply.
 */
export function sheetEdit(edits:Record<string,string>,index:number,column:number,generated:string) {
  const key = sheetCellKey(index,column), replaced = edits[key+'@']
  return replaced === undefined || replaced === generated ? edits[key] : undefined
}

export function sheetMethods(edits:Record<string,string>,index:number,source:string,methods:string[]) {
  const edited = sheetEdit(edits,index,7,source)
  return edited === undefined ? methods.map(name=>name === source) : methods.map((_,i)=>edited.split(',').includes(String(i)))
}

export function sheetValues(row:string[],index:number,edits:Record<string,string>,yesNo:string[],methods:string[]) {
  return row.map((value,column)=>{
    const edited = sheetEdit(edits,index,column,value)
    if (column === 2) return yesNo.map((name,n)=>((edited === undefined ? value.includes('☑'+name) : edited === String(n)) ? '☑' : '□')+name).join(' ')
    if (column === 7) {
      const checked = sheetMethods(edits,index,value,methods)
      return methods.filter((_,i)=>checked[i]).join(' / ')
    }
    return edited ?? value
  })
}

export function surveyForm(rows: SurveyRow[], lang: Lang) {
  const publicMethod = text('HP・公開地図','Website / public map')[lang]
  const {references,notes} = surveyReferences(rows,lang)
  return { references, owner: '', columns:sheetColumns.map(c => c[lang]), rows:rows.map((r,index) => {
    const answered = r.status === 'answered'
    const published = usesPublicData(r)
    return [String(r.no), r.label, [text('有','Yes'),text('無','No')].map((v,i)=>(r.applies === (i===0) ? '☑' : '□')+v[lang]).join(' '),
      answered || published || [1,3,4,6,8,9,11].includes(r.no) ? r.value : '', laws[r.no-1]?.[lang] ?? '', answered ? r.replyOffice || '' : published ? text('公開データ（窓口未確認）','Public data (office unverified)')[lang] : '',
      (answered || published) && r.date ? jstDate(r.date) : '', answered ? (r.replyByMail ? text('メール','Email') : text('窓口・電話','Office / phone'))[lang] : published ? publicMethod : '', notes[index]]
  })}
}

/** Excel's HTML importer supports borders and merged cells without a workbook library. */
export function surveyWorkbook(cells: string[][], lang: Lang) {
  const escapeCell = (value: string) => {
    const literal = value.replace(/^(\s*[=+@-])/, "'$1")
    return literal.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>')
  }
  const table = cells.map(row => {
    const heading = row.length === 1 && row[0].length < 48
    const tag = heading ? 'th' : 'td'
    const columns = row.map((cell,index) => {
      const span = row.length === 2 ? (index === 0 ? 3 : sheetColumns.length-3)
        : index === row.length-1 ? sheetColumns.length-row.length+1 : 1
      return `<${tag} colspan="${span}">${escapeCell(cell)}</${tag}>`
    })
    return '<tr>'+columns.join('')+'</tr>'
  }).join('\n')
  return '\ufeff<!doctype html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" lang="'+lang+'"><head><meta charset="utf-8"><meta name="ProgId" content="Excel.Sheet"><style>'+
    '@page{size:A4 portrait}table{border-collapse:collapse}th,td{border:1px solid #777;padding:3px;vertical-align:top;mso-number-format:"\\@";white-space:normal}th{background:#e7edea;text-align:left}'+
    '</style></head><body><table><colgroup>'+[36,160,75,320,120,160,120,150,140].map(w=>'<col width="'+w+'">').join('')+'</colgroup>'+table+'</table></body></html>'
}
