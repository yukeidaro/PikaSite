import { recordUsage } from '../backend/client'
import { Fragment, useEffect, useState } from 'react'
import { dataUrl } from '../data'
import { UTILITIES } from '../data/utilitySources'
import { text, type Text } from '../types'
import { exportRows, fallbackNotice, formDraft, statuses, type DraftProps, type Forms } from '../engine/utilitySheet'
import './utilityForm.css'

export const draftTitle = text('申込書の下書き', 'Form draft')
let pending: Promise<Forms> | undefined
function loadForms() {
  pending ??= fetch(dataUrl('utility-forms.json')).then(response => {
    if (!response.ok) throw Error(String(response.status))
    return response.json() as Promise<Forms>
  }).catch(error => { pending = undefined; throw error })
  return pending
}

const categories: Record<string, Text> = {
  applicant: text('申込者', 'Applicant'), site: text('需要場所', 'Site'), power: text('電力', 'Power'),
  schedule: text('時期', 'Schedule'), equipment: text('設備', 'Equipment'), consent: text('承諾', 'Consent'), other: text('その他', 'Other'),
}
const headings = {
  method: text('提出方法', 'Submission'), who: text('申込者', 'Who can apply'), detail: text('回答期間', 'Reply time'),
  attachments: text('添付資料', 'Attachments'), limits: text('申込上限', 'Application limits'),
}
type Props = DraftProps & { compact?: boolean; copy?: (value: string) => void; onReady?: (ready: boolean) => void }
export function UtilityFormDraft(props: Props) {
  const { lang, onReady } = props
  const [data, setData] = useState<Forms>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    loadForms().then(result => { if (active) { setData(result); onReady?.(true) } })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [attempt, onReady])
  if (!data) return <p role="status">{failed ? <>{text('書式を読み込めませんでした。', 'Could not load the forms.')[lang]} <button onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>{text('再試行', 'Retry')[lang]}</button></> : text('書式を読み込み中…', 'Loading forms…')[lang]}</p>
  return <LoadedFormDraft {...props} data={data} />
}

export function LoadedFormDraft({ data, compact, copy, ...props }: Props & { data: Forms }) {
  const { lang } = props
  const [retailer, setRetailer] = useState(false)
  const { area, form, fallback, rows, supplement } = formDraft(data, props, retailer)
  const t = (value: Text) => text(value.ja, value.en)[lang]
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob(['\ufeff', exportRows([...rows, ...supplement], 'csv')], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'PikaSite-' + (area ?? 'occto') + '.csv'
    link.click()
    void recordUsage('export', props.site.id)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className={'utility-form' + (compact ? ' compact' : '')}>
    <h4>{compact && t(draftTitle) + ' · '}{area && !fallback ? UTILITIES[area][lang] : 'OCCTO LP1'}</h4>
    {fallback && <p>{t(fallbackNotice)}</p>}
    {!compact && <><p>{t(form.summary.basis)}</p><dl>
      {(['method', 'who', 'detail', 'attachments', 'limits'] as const).map(key => {
        const value = form.summary[key]
        return value && <div key={key}><dt>{t(headings[key])}</dt><dd>{key === 'detail' && t(text('約2週間は工事の要否・種別のみ。工期・概算費用の検討にはさらに時間がかかります。', 'About two weeks covers only whether works are needed and their type. Schedule and cost estimates take longer.')) + ' '}{t(value)}</dd></div>
      })}
      <div><dt>{t(text('検討料', 'Study fee'))}</dt><dd>{form.submission.fee ? t(text(form.submission.fee, 'The study is free.')) : t(text('記載なし', 'Not stated'))}</dd></div>
      <div><dt>{t(text('土地の権利書類', 'Land-rights documents'))}</dt><dd>{t(text('需要側の事前検討で提出を求める記載も、不要とする記載もありません。需要者の承諾状況や図面は書式・案内で確認してください。', 'The demand-side materials neither request ownership documents nor say they are unnecessary. Check the form and guide for consumer consent and drawings.'))}</dd></div>
    </dl><p><a href={form.guideUrl} target="_blank" rel="noreferrer">{t(text('公式の申込案内', 'Official application guide'))}</a></p>
    <ul>{form.files.filter(file => file.kind === 'form').map(file => <li key={file.url}><a href={file.url} target="_blank" rel="noreferrer">{file.title} ({file.format.toUpperCase()})</a></li>)}</ul></>}
    {area === 'hokkaido' && <label>{t(text('使用する書式', 'Form to use'))} <select value={retailer ? 'retailer' : 'contractor'} onChange={e => setRetailer(e.target.value === 'retailer')}>
      <option value="contractor">{t(text('電気工事会社等（新設）', 'Contractor (new supply)'))}</option><option value="retailer">{t(text('小売電気事業者（LP1）', 'Retailer (LP1)'))}</option>
    </select></label>}
    <table><thead><tr>{[text('項目（書式どおり）', 'Field (as printed)'), text('PikaSiteが入れる値', 'PikaSite draft value'), text('状態', 'Status')].map(header => <th key={header.en}>{t(header)}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <Fragment key={i}>
        {row.section !== rows[i-1]?.section && <tr><th className="form-section" colSpan={3}>{t(text(row.section, data.sectionNames[row.section]))}</th></tr>}
        <tr><th scope="row">{row.label}{lang === 'en' && categories[row.category] && <small> · {t(categories[row.category])}</small>}{row.required && <small> · {t(text('必須', 'Required'))}</small>}</th><td>{row.value}</td><td><span className={'draft-status ' + row.status}>{t(statuses[row.status])}</span></td></tr>
      </Fragment>)}
        {!!supplement.length && <tr><th className="form-section" colSpan={3}>{t(text('申込みの補足', 'Application notes'))}</th></tr>}
        {supplement.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.value}</td><td><span className={'draft-status ' + row.status}>{t(statuses[row.status])}</span></td></tr>)}
      </tbody></table>
    {!compact && <div>{copy && <button className="button secondary small-button" onClick={() => copy(exportRows([...rows, ...supplement], 'tsv'))}>{t(text('コピー', 'Copy'))}</button>} <button className="button secondary small-button" onClick={exportCsv}>{t(text('CSVで書き出す', 'Export CSV'))}</button></div>}
    <p className="small">{t(text('この下書きは PikaSite が公式の書式を読んで作ったものです。申込み前に必ず最新の書式で確認してください。', 'PikaSite prepared this draft from the official forms. Check the latest form before applying.'))} {t(text('確認日', 'Read on'))} {data.note.readDate}</p>
  </section>
}
