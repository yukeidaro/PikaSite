import { planningValue } from '../engine/planningData'
import { projectRead, projectWrite } from '../backend/cloudStore'
import { recordUsage } from '../backend/client'
import { useEffect, useState } from 'react'
import { jstDate } from '../format'
import { text, type Assumptions, type Evaluation, type Lang, type Site } from '../types'
import { sitePlace } from '../engine/addressLots'
import { downloadCsv, spreadsheet, downloadFile, surveyFilename, type SurveyRow } from '../engine/deliverable'
import { sheetMethods, sheetValues, sheetCellKey, procedureRows, surveyForm, surveyWorkbook } from '../engine/surveyForm'

const attachments = [
  text('位置図', 'Location map'), text('公図写し', 'Cadastral map copy'),
  text('登記事項証明書', 'Registry certificate'), text('都市計画図', 'Planning map'),
  text('ハザードマップ', 'Hazard map'), text('埋蔵文化財包蔵地の地図', 'Buried cultural property map'),
  text('現況写真', 'Site photos'), text('周辺概要図', 'Vicinity map'),
]
const hazardGroups = [
  {label:text('洪水','Flood'), ids:['flood']}, {label:text('内水','Inland flooding'), ids:[]},
  {label:text('高潮','Storm surge'), ids:['surge']}, {label:text('土砂','Landslide'), ids:['debris','steep','landslip']},
  {label:text('津波','Tsunami'), ids:['tsunami']},
]
const services = [text('上水道','Water'), text('下水道','Sewer'), text('ガス','Gas')]
const headings = [
  text('用地調査票','Land survey sheet'), text('物件の表示','Property'),
  text('調査結果','Survey results'), text('総合所見・参考事項','Findings and notes'),
  text('添付資料一覧','Attachments'), text('参考文献・出典','References'), text('注記','Notes'),
]
const metadata = [
  {key:'date',label:text('調査日','Survey date')}, {key:'number',label:text('調査番号','Survey number')},
  {key:'author',label:text('作成者（所属・氏名）','Prepared by (organization and name)')},
  {key:'recipient',label:text('提出先','Recipient')},
] as const
const notice = text(
  '本票は調査日時点の公開情報及び窓口への確認結果に基づく参考資料です。最終的な確認・手続は、法令を所管する行政機関への照会により行ってください。市町村によっては条例や指導要綱等による手続が必要な場合があります。',
  'This sheet reflects public information and office replies available on the survey date. Confirm requirements and complete procedures with the responsible authorities. Local ordinances and guidelines may require additional procedures.',
)
type Fields = { cells:Record<string,string>;date:string; number:string; author:string; recipient:string; notes:string; sources:string; checked:number[]}
type Props = {retry:()=>void;pendingRows:number[];site:Site; result:Evaluation; rows:SurveyRow[]; lang:Lang; assumptions:Assumptions;locationSheet:(onReady:(ready:boolean)=>void)=>React.ReactNode}

function readFields(key: string): Fields {
  const defaults: Fields = {cells:{},date:'', number:'', author:'', recipient:'', notes:'', sources:'', checked:[]}
  try {
    const stored = JSON.parse(projectRead(key,localStorage) || '{}')
    if (stored?.cells && Object.hasOwn(stored.cells,'property.4')) {
      delete stored.cells['property.4']
      projectWrite(key,JSON.stringify(stored),localStorage)
    }
    for (const k of ['date','number','recipient','notes','sources'] as const) {
      if (typeof stored?.[k] === 'string') defaults[k] = stored[k]
    }
    if (Array.isArray(stored?.checked)) defaults.checked = stored.checked.filter((n:unknown) => Number.isInteger(n))
    if (stored.cells && typeof stored.cells === 'object') defaults.cells = Object.fromEntries(Object.entries(stored.cells).filter((entry): entry is [string,string] => typeof entry[1] === 'string'))
    defaults.author = projectRead('pika:survey-author',localStorage) || ''
  } catch { /* A fresh form can be filled in if storage is unavailable. */ }
  return defaults
}

export default function SurveyForm({retry,pendingRows,site, result, rows, lang, assumptions,locationSheet}: Props) {
  // The optional print page must not change the user's saved or exported checklist.
  const [includeMap,setIncludeMap]=useState(false)
  const [mapReady,setMapReady]=useState(false)
  const key = 'pika:survey:'+site.id
  const [fields,setFields] = useState(() => readFields(key))
  useEffect(() => {
    const refresh = (event:Event) => { if ([key,'pika:survey-author'].includes((event as CustomEvent<string>).detail)) setFields(readFields(key)) }
    window.addEventListener('pika:projects',refresh)
    return () => window.removeEventListener('pika:projects',refresh)
  },[key])
  const [message,setMessage] = useState('')
  const t = (ja:string,en:string) => text(ja,en)[lang]
  const model = surveyForm(rows,lang)
  const titles = headings.map(h => h[lang])
  const recipient = lang === 'ja' && fields.recipient.trim() ? fields.recipient.replace(/\s*殿$/,'')+' 殿' : fields.recipient
  const update = (patch: Partial<Fields>) => {
    const next = {...fields,...patch}
    setFields(next)
    try {
      const {author,...perSite} = next
      projectWrite(key,JSON.stringify(perSite),localStorage)
      if ('author' in patch) projectWrite('pika:survey-author',author,localStorage)
    } catch { setMessage(t('入力はこの画面だけに保持します。','Changes are available in this view only.')) }
  }

  const setCell = (key:string,value:string) => update({cells:{...fields.cells,[key]:value}})
  /** A table edit remembers the value it replaced, so a newer reply that changes that value takes over. */
  const setTableCell = (i:number,j:number,value:string) => update({cells:{...fields.cells,[sheetCellKey(i,j)]:value,[sheetCellKey(i,j)+'@']:body[i][j]}})
  const yesNo = [t('有','Yes'),t('無','No')]
  // メール is last so the checkbox numbers saved before it was added keep their meaning.
  const methods = [t('HP・公開地図','Website / public map'),t('窓口・電話','Office / phone'),t('現地','Site visit'),t('メール','Email')]
  const classification=result.planning?planningValue(result.planning,'classification',lang):''
  const options = [t('市街化区域','Urbanization area'),t('市街化調整区域','Urbanization control area'),t('非線引き区域','Undivided planning area'),t('準都市計画区域','Quasi-planning area'),t('都市計画区域外','Outside planning area')]
  const metrics = result.categories.flatMap(c => c.metrics)
  const method = t('HP・公開地図','Website / public map')
  const body = model.rows.flatMap((row,index) => {
    const item = rows[index]
    if (item.no === 11) {
      // Individual layers can have different retrieval dates and coverage.
      const breakdown = hazardGroups.map(({label,ids}) => {
        const found = metrics.filter(m => ids.includes(m.id) && m.knownFraction)
        const value = found.map(m => (ids.length > 1 ? m.label[lang]+' ' : '')+(m.surveyValue ?? m.value)[lang]).join(' / ')
        const dates = [...new Set(found.flatMap(m => m.retrievedAt ? [jstDate(m.retrievedAt)] : []))]
        const applies = found.some(m=>m.knownVerdict === 'caution' || m.knownVerdict === 'fail') ? 0
          : ids.length && found.length === ids.length && found.every(m=>m.knownFraction === 1 && m.knownVerdict === 'pass') ? 1 : -1
        const mark = yesNo.map((name,i)=>(i === applies ? '☑' : '□')+name).join(' ')
        return ['',label[lang],mark,value,'',found.length ? t('公開データ（窓口未確認）','Public data (office unverified)') : '',dates.join(' / '),found.length ? method : '','']
      })
      const summary = [...row]
      if (item.status !== 'answered') summary[3] = ''
      return [summary,...breakdown]
    }
    if (item.no === 15) return [item.waterReply ? row.map((v,j)=>j === 3 ? v.replace(t('水道','Water')+' '+item.waterReply!.value,'').replace(/^ \/ /,'') : v) : row,...services.map((service,i) => {
      const water = i === 0 ? item.waterReply : undefined
      return ['',service[lang],'',water?.value ?? '','',water?.who ?? '',water?.date || '',
        water ? water.byMail ? t('メール','Email') : t('窓口・電話','Office / phone') : '','']
    })]
    return [row]
  })
  for (const label of [t('その他の法令・条例（法令名：　）','Other laws or ordinances (name:    )'),t('上記以外の相談先','Additional contacts')]) {
    body.push(['',label,'','','','','','',''])
  }
  const methodSelections = (i:number) => sheetMethods(fields.cells,i,body[i][7],methods)
  const editedBody = body.map((row,i)=>sheetValues(row,i,fields.cells,yesNo,methods))
  let sourceRow = 0
  const loadingLines = new Set<number>()
  editedBody.slice(0,-2).forEach((row,i)=>{
    if (row[0]) sourceRow = Number(row[0])
    if (pendingRows.includes(sourceRow)) loadingLines.add(i)
  })
  const scale = assumptions.targetStated ? t('希望 IT ','Target IT ')+assumptions.targetMw+' MW'
    : result.fit.itMw > 0 ? t('配置の上限 ','Layout limit ')+result.fit.itMw.toFixed(1)+' MW' : t('規模は未定','Capacity undecided')
  const property = [
    [t('所在（地番）','Location (lot)'),sitePlace(site,lang)],
    [t('地目（登記／現況）','Land category (registered / current)'),''],
    [t('登記簿面積／実測面積','Registered / surveyed area'),''],
    [t('図上面積','Map-measured area'),Math.round(result.areaM2).toLocaleString(lang)+' m²'+(site.registryParts?' · '+site.boundaryBasis?.[lang]:'' )],
    [t('所有者（登記名義人）','Registered owner'),model.owner],
    [t('都市計画の区域の別','Planning area classification'),''],
    [t('計画用途・計画規模','Proposed use and capacity'),t('データセンター','Data center')+' · '+scale],
  ]
  const paired:Record<number,string[]> = {
    1:[t('地目（登記）','Registered land category'),t('地目（現況）','Current land use')],
    2:[t('登記簿面積','Registered area'),t('実測面積','Surveyed area')],
  }
  for (const i of [1,2,5]) {
    const value = fields.cells['property.'+i] ?? ''
    if (paired[i]) {
      const pair = paired[i].map((_,n)=>fields.cells['property.'+i+'.'+n] ?? '')
      property[i][1] = pair.some(Boolean) ? pair.join(' ／ ') : ''
    } else property[i][1] = i === 5 ? options[Number(value || -1)] || classification : value
  }
  const procedure = procedureRows(rows,result)
  const fill = result.fill
  const verifyFill = fill && 'shares' in fill && (fill.metres !== undefined || ['both','partial','unspecified'].includes(fill.state))
  const pending = rows.filter(r => !procedure.includes(r) && (r.status === 'estimate' && [1,9].includes(r.no) && /窓口|収録なし|不明|office|unavailable|unknown/i.test(r.value+' '+(r.no===1?classification:'')) || r.status === 'ask' || r.status === 'partial' || r.no === 6 && r.status === 'estimate' && verifyFill))
  const outstanding = pending.map(r => {
    const reason = r.status === 'ask' ? t('窓口未確認','Awaiting office confirmation') : r.status === 'estimate' ? t('概略図のため窓口で確認','Approximate map. Confirm with the office.') : t('公開資料は一部のみ','Partial public coverage')
    return '№'+r.no+' '+reason
  })
  const remarks = [
    [t('手続が必要になりそうな項目','Items to check for procedures'),procedure.map(r=>'№'+r.no+' '+r.label).join('\n')],
    [t('未確認の項目と理由','Outstanding items and reasons'),outstanding.join('\n')],
  ]
  const references = [...model.references,...fields.sources.split('\n').map(v=>v.trim()).filter(Boolean)]
  const exportSheet = (csv = false) => {
    const cells = [
      [titles[0]], ...metadata.map(({key,label}) => [label[lang],key === 'recipient' ? recipient : fields[key]]),
      [titles[1]],...property,[titles[2]],model.columns,...editedBody,[titles[3]],...remarks,[t('自由記入','Comments'),fields.notes],
      [titles[4]],...attachments.map((v,i) => [fields.checked.includes(i) ? '☑' : '□',v[lang]]),
      [titles[5]],...references.map((v,i) => [String(i+1),v]),[titles[6]],[notice[lang]],
    ]
    const filename = surveyFilename(site.name[lang]).replace(/^調査成果表_/,'用地調査票_').replace(/\.csv$/,'.xls')
    if (csv) downloadCsv(spreadsheet(cells),filename.replace(/\.xls$/,'.csv'))
    else downloadFile(surveyWorkbook(cells,lang),filename,'application/vnd.ms-excel;charset=utf-8')
    void recordUsage('export',site.id)
    setMessage(t('用地調査票を書き出しました','Land survey sheet exported'))
  }

  return <><article className="land-form">
    <div className="survey-actions no-print">
      <button disabled={!!pendingRows.length || includeMap && !mapReady} className="button secondary" onClick={() => {window.print(); void recordUsage('export',site.id)}}>{t('印刷','Print')}</button>
      <label className="button secondary"><input type="checkbox" checked={includeMap} onChange={e=>{setIncludeMap(e.target.checked);setMapReady(false)}}/>{t('印刷に位置図を添付','Append location map to printout')}</label>
      <button disabled={!!pendingRows.length} className="button secondary" onClick={()=>exportSheet()}>{t('Excelで開ける形式で書き出す','Export for Excel')}</button>
      <button disabled={!!pendingRows.length} className="button secondary" onClick={()=>exportSheet(true)}>{t('CSVで書き出す','Export CSV')}</button>
      <span role="status">{message}</span>
      {includeMap && <button onClick={()=>document.getElementById('location-sheet')?.scrollIntoView()}>{mapReady?t('末尾の位置図を見る','Preview attached map'):t('末尾の位置図を確認してください','Check the location map below')} ↓</button>}
    </div>
    <h1>{titles[0]}</h1>
    <div className="sheet-meta">{metadata.map(({key,label}) => <label key={key}>{label[lang]}
      {key==='date' && <span className="print-field">{fields.date}</span>}
      <input className={key==='date'?'no-print':undefined} data-iso={key==='date' ? fields.date : undefined} type={key==='date'?'date':'text'} value={fields[key]} onChange={e => update({[key]:e.target.value})}/>
      {key==='recipient' && lang==='ja' && !fields.recipient.trimEnd().endsWith('殿') && <span>殿</span>}
    </label>)}</div>
    <h2>{titles[1]}</h2>
    <dl>{property.map(([k,v],i) => <div key={k}><dt>{k}</dt><dd>{[1,2,5].includes(i) ? <><span className="print-field">{v}</span>{i === 5
      ? <select className="no-print" aria-label={k} value={fields.cells['property.5'] ?? ''} onChange={e=>setCell('property.5',e.target.value)}><option value="">{classification}</option>{options.map((o,n)=><option key={n} value={n}>{o}</option>)}</select>
      : paired[i] ? <div className="property-pair no-print">{paired[i].map((label,n)=><label key={n}>{label}<input value={fields.cells['property.'+i+'.'+n] ?? ''} onChange={e=>setCell('property.'+i+'.'+n,e.target.value)}/></label>)}</div>
      : <input className="no-print" aria-label={k} value={v} onChange={e=>setCell('property.'+i,e.target.value)}/>}</> : v}</dd></div>)}</dl>
    <h2>{titles[2]}</h2>
    <div className="sheet-grid"><table>
      <colgroup>{[3,14,7,0,9,13,8,9,13].map((width,i) => <col key={i} style={{width:width ? width+'%' : undefined}}/>)}</colgroup>
      <thead><tr>{model.columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{editedBody.map((row,i) => loadingLines.has(i) ? <tr key={i}><td>{row[0]}</td><th scope="row">{row[1]}</th><td colSpan={7}>{t('取得中…','Loading…')}</td></tr> : <tr key={i}>{row.map((value,j) => {
        const label = (row[1] || String(i+1))+' · '+model.columns[j]
        if (j === 1 && i < body.length-2) return <th key={j} scope="row">{value}</th>
        let control
        if (j === 2 || j === 7) control = (j === 2 ? yesNo : methods).map((name,n) => {
          const checked = j === 2 ? value.includes('☑'+name) : methodSelections(i)[n]
          return <label key={name}><input type="checkbox" checked={checked} aria-label={label+' · '+name} onChange={e=>{
            if (j === 2) setTableCell(i,j,e.target.checked ? String(n) : '')
            else setTableCell(i,j,methods.flatMap((_,m)=>(m === n ? e.target.checked : methodSelections(i)[m]) ? [m] : []).join(','))
          }}/>{name}</label>
        })
        else if (j === 8 || j === 5) control = <textarea aria-label={label} rows={2} value={value} onChange={e=>setTableCell(i,j,e.target.value)}/>
        else if (j === 6 && value.includes(' / ')) control = <span>{value}</span>
        else if (j === 6 || i >= body.length-2 && j > 0) control = <input aria-label={label} data-iso={j===6 ? value : undefined} type={j === 6 ? 'date' : 'text'} value={value} onChange={e=>setTableCell(i,j,e.target.value)}/>
        return <td key={j}>{j===6 && value && <small>{body[i][7]===method ? t('データ取得日','Retrieved') : [methods[1],methods[3]].includes(body[i][7]) ? t('回答日','Reply date') : ''}</small>}{control ? <><div className="no-print">{control}</div><span className="print-field">{value}</span></> : value}{j===3 && rows[Number(row[0])-1]?.status!=='answered' && (['1','9'].includes(row[0]) && result.planning?.state==='failed' || ['3','8'].includes(row[0]) && result.landUse?.state==='failed') && <button className="no-print" onClick={retry}>{t('再試行','Retry')}</button>}</td>
      })}</tr>)}</tbody>
    </table></div>
    <section className="sheet-end">
      <h2>{titles[3]}</h2>
      {remarks.map(([k,v]) => <div key={k}><b>{k}</b><p className="sheet-writing">{v}</p></div>)}
      <label>{t('自由記入','Comments')}<textarea value={fields.notes} onChange={e => update({notes:e.target.value})}/></label>
      <p className="print-field sheet-writing">{fields.notes}</p>
      <h2>{titles[4]}</h2>
      <div className="sheet-attachments">{attachments.map((a,i) => <label key={a.ja}>
        <input type="checkbox" disabled={i===0 && includeMap && mapReady} checked={i===0 && includeMap && mapReady || fields.checked.includes(i)} onChange={e => update({checked:e.target.checked
          ? [...fields.checked,i] : fields.checked.filter(n => n !== i)})}/>{a[lang]}
      </label>)}</div>
      <h2>{titles[5]}</h2>
      <ol>{references.map((v,i) => <li key={i}>{v}</li>)}</ol>
      <label className="no-print">{t('追加の出典','Additional sources')}<textarea value={fields.sources} onChange={e => update({sources:e.target.value})}/></label>
      <h2>{titles[6]}</h2><p>{notice[lang]}</p>
    </section>
  </article>
  {includeMap && <div id="location-sheet" className={mapReady?'':'no-print'}>{locationSheet(setMapReady)}</div>}
  </>
}
