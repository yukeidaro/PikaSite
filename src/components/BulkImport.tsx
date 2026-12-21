import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { jstDate } from '../format'
import { METRIC_VERDICTS, tr, VERDICTS } from '../i18n'
import { readBulkPreferences, writeBulkPreferences } from '../storage'
import { text, type Assumptions, type Lang, type SavedSite, type Text, type Verdict } from '../types'
import { bulkHeaders, MAX_BULK_ROWS, parseBulkInput, type BulkRow } from '../engine/bulkImport'
import { MAX_BULK_BYTES } from '../config'
import { bulkScreenError, screenBulkRow } from '../engine/bulkScreen'
import { downloadCsv, spreadsheet } from '../engine/deliverable'
import { answerAge, answerTiming, separationTitle, unknownAnswer } from '../engine/powerAnswer'
import { maxSeparationM, separationValue } from '../engine/residenceSeparation'
import { projectDecision } from '../engine/project'
import { Modal } from './ui'
import './bulkImport.css'

const labels = {
  input: text('候補地一覧を貼り付け', 'Paste candidate list'),
  file: text('CSV・TSVファイル', 'CSV or TSV file'),
  template: text('CSVひな形', 'CSV template'),
  settings: text('一括評価の設定', 'Batch settings'),
  ageLimit: text('回答の再確認を促す経過月数', 'Months before an answer is flagged as old'),
  format: text('Excel・スプレッドシート、またはPDFから候補地ごとに1行ずつ貼り付け', 'Paste from a spreadsheet or PDF, one candidate per row'),
  preview: text('取込プレビュー', 'Import preview'),
  results: text('一括評価結果', 'Batch screening results'),
  run: text('一括評価して保存', 'Screen and save'),
  cancel: text('中止', 'Cancel'),
  cancelled: text('中止しました', 'Cancelled'),
  new: text('新しい取込', 'New import'),
  progress: text('評価中', 'Screening'),
  finished: text('処理済み', 'Processed'),
  saved: text('保存済み', 'Saved'),
  export: text('CSVで書き出す', 'Export CSV'),
  number: text('行', 'Row'),
  candidate: text('候補地', 'Candidate'),
  issues: text('確認事項', 'Issues'),
  verdict: text('総合判定', 'Verdict'),
  hazard: text('洪水・その他の災害', 'Flood and other hazards'),
  zoning: text('用途地域', 'Zoning'),
  substation: text('最寄り変電所（直線）', 'Nearest substation (straight line)'),
  age: text('回答の経過', 'Answer age'),
  filter: text('判定で絞り込む', 'Filter by verdict'),
  search: text('候補地名・所在地で検索', 'Search name or location'),
  all: text('すべての判定', 'All verdicts'),
  off: text('設定なし', 'Off'),
  error: text('未評価', 'Not screened'),
  empty: text('条件に合う候補地はありません。', 'No candidates match these filters.'),
  invalid: text('評価前に入力を修正してください。', 'Correct the input before screening.'),
  noSave: text('評価結果を保存できませんでした。保存容量を確かめてください。', 'Could not save the result. Check available storage.'),
  fileError: text('CSV・TSVファイルを読み込めませんでした。', 'Could not read the CSV or TSV file.'),
  preferenceError: text('一括評価の設定を保存または読み込みできませんでした。', 'Could not save or load batch preferences.'),
  preferenceInvalid: text('設定の数値を確かめてください。', 'Check the numeric settings.'),
  size: text('取込できるファイル・テキストは1 MBまでです。', 'Files and text are limited to 1 MB.'),
  limit: text(`一度に取り込めるのは${MAX_BULK_ROWS}件までです。`, `Import up to ${MAX_BULK_ROWS} candidates at a time.`),
  header: text('見出しに所在地か地番を含め、同じ項目が重複しないようにしてください。', 'Include an address or lot header and remove duplicate headers.'),
}
const issueLabels = {
  location: text('所在地・地番を入力', 'Enter an address or lot'),
  columns: text('見出しにない列があります', 'Extra columns'),
  quoting: text('引用符の対応を確認', 'Check quotation marks'),
  capacity: text('回答容量は数値とkWまたはMW', 'Use a number and kW or MW'),
  energization: text('受電時期は西暦の年月または年月日', 'Use a Gregorian year-month or date for energization'),
  answered: text('回答日は西暦の年月日', 'Use a full Gregorian answer date'),
  futureAnswer: text('回答日が未来の日付です', 'Answer date is in the future'),
  lines: text('回線数は1または2', 'Use 1 or 2 lines'),
  pole2: text('1回線の回答に2回線目の電柱番号があります', 'Line 2 pole entered for a one-line answer'),
}
type Outcome = { saved: SavedSite } | { issue: Text } | undefined
const columns = ['candidate', 'hazard', 'zoning', 'separation', 'substation', 'capacity', 'energization', 'lines', 'answered', 'age', 'verdict'] as const
type Column = typeof columns[number]
const headings = { ...bulkHeaders, ...labels, separation: separationTitle }
type Props = {
  open: boolean; lang: Lang; assumptions: Assumptions; external: boolean; rectangleHa: number
  onSave: (entry: SavedSite) => boolean; onOpen: (entry: SavedSite) => void; onClose: () => void; seedCsv?: string
}

export default function BulkImport({ open, lang, assumptions, external, rectangleHa, onSave, onOpen, onClose, seedCsv }: Props) {
  const t = (key: keyof typeof labels) => labels[key][lang]
  const unknown = unknownAnswer[lang]
  const [input, setInput] = useState<{ value: string; format?: 'csv' | 'tsv' }>(() => seedCsv ? { value: seedCsv, format: 'csv' } : { value: '' })
  const [initial] = useState(readBulkPreferences)
  const [months, setMonths] = useState(String(initial.months))
  const [minimum, setMinimum] = useState(String(initial.minimum ?? 50))
  const [enabled, setEnabled] = useState(initial.minimum !== undefined)
  const [preferenceError, setPreferenceError] = useState(initial.error)
  const [fileError, setFileError] = useState<keyof typeof labels>()
  const [reading, setReading] = useState(false)
  const [outcomes, setOutcomes] = useState<Outcome[]>()
  const [running, setRunning] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ column: Column; ascending: boolean }>()
  const controller = useRef<AbortController>(null)
  const now = jstDate(new Date().toISOString())
  const { rows, issue } = useMemo(() => parseBulkInput(input.value, now, input.format), [input, now])
  const minimumM = enabled ? Number(minimum) : undefined
  const monthCount = Number(months)
  const validSettings = !!months && Number.isInteger(monthCount) && monthCount >= 0 && monthCount <= 120
    && (minimumM === undefined || Number.isInteger(minimumM) && minimumM >= 1 && minimumM <= maxSeparationM)
  const eligible = rows.filter(row => !row.issues.length).length
  useEffect(() => () => controller.current?.abort(), [])
  const runSeed = useEffectEvent(() => { if (!issue) void run() })
  useEffect(() => {
    if (!seedCsv) return
    const timer = setTimeout(() => runSeed(), 0)
    return () => clearTimeout(timer)
  }, [seedCsv])

  async function readFile(file: File) {
    setFileError(undefined)
    if (file.size > MAX_BULK_BYTES) { setFileError('size'); return }
    if (!/\.(csv|tsv)$/i.test(file.name)) { setFileError('fileError'); return }
    setReading(true)
    try {
      const bytes = await file.arrayBuffer()
      const [first, second] = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2))
      const encoding = first === 255 && second === 254 ? 'utf-16le' : first === 254 && second === 255 ? 'utf-16be' : 'utf-8'
      let value: string
      try { value = new TextDecoder(encoding, { fatal: true }).decode(bytes) }
      catch (error) {
        if (encoding !== 'utf-8') throw error
        value = new TextDecoder('shift_jis', { fatal: true }).decode(bytes)
      }
      setInput({ value, format: /\.tsv$/i.test(file.name) ? 'tsv' : 'csv' })
    } catch { setFileError('fileError') }
    finally { setReading(false) }
  }

  async function run() {
    if (!validSettings || controller.current || !eligible) return
    try { writeBulkPreferences(monthCount, minimumM); setPreferenceError(false) }
    catch { setPreferenceError(true) }
    const scenario = { ...assumptions, powerAnswerMaxMonths: monthCount, residenceSeparationM: minimumM }
    const abort = new AbortController()
    controller.current = abort
    setCancelled(false)
    setRunning(true)
    setOutcomes(rows.map(row => row.issues.length ? { issue: labels.invalid } : undefined))
    let cursor = 0
    async function worker() {
      while (!abort.signal.aborted && cursor < rows.length) {
        const index = cursor++
        const row = rows[index]
        if (row.issues.length) continue
        let outcome: Outcome
        try {
          const saved = await screenBulkRow(row, scenario, rectangleHa, external, abort.signal)
          if (abort.signal.aborted) return
          outcome = onSave(saved) ? { saved } : { issue: labels.noSave }
        } catch (error) {
          if (abort.signal.aborted) return
          outcome = { issue: bulkScreenError(error) }
        }
        setOutcomes(current => current?.map((entry, i) => i === index ? outcome : entry))
      }
    }
    await Promise.all([worker(), worker()])
    if (abort.signal.aborted) {
      setCancelled(true)
      setOutcomes(current => current?.map(entry => entry ?? { issue: labels.cancelled }))
    }
    controller.current = null
    setRunning(false)
  }

  const close = () => { controller.current?.abort(); onClose() }
  const reset = () => { setOutcomes(undefined); setInput({ value: '' }); setFilter('all'); setSort(undefined); setQuery(''); setFileError(undefined) }
  const location = (row: BulkRow) => [row.address, row.lot].filter(Boolean).join(' ')
  const verdictOrder: Verdict[] = ['pass', 'caution', 'fail', 'unknown']
  const previewValues = (row: BulkRow) => {
    const answer = row.powerAnswer
    return [row.name, row.address, row.lot, answer?.capacityKw === undefined ? '' : String(answer.capacityKw), answer?.energizationDate, answer?.utility, answer?.answeredOn,
      answer?.lines?.toString(), row.poleNumbers?.line1, row.poleNumbers?.line2, row.notes].map(value => value ?? '')
  }
  const results = outcomes && rows.map((row, index) => {
    const outcome = outcomes[index]
    const saved = outcome && 'saved' in outcome ? outcome.saved : undefined
    const evaluation = saved?.evaluation
    const hazards = evaluation?.categories.find(c => c.id === 'hazards')
    const flood = hazards?.metrics.find(m => m.id === 'flood')
    const other = hazards?.metrics.filter(m => m.id !== 'flood' && (m.verdict === 'fail' || m.verdict === 'caution')) ?? []
    const zoning = evaluation?.categories.find(c => c.id === 'regulation')?.metrics.find(m => m.id === 'zoning')
    const separation = evaluation?.separation
    const km = evaluation?.nearestSupply?.km
    const answer = row.powerAnswer
    const ageMonths = saved?.assumptions.powerAnswerMaxMonths ?? monthCount
    const decision = saved && projectDecision(saved.evaluation, saved.assumptions, saved.inquiries, lang)
    const status = decision?.verdict ?? (outcome ? 'error' : 'pending')
    const cells: Record<Column, string> = {
      candidate: row.name || location(row) || unknown,
      hazard: hazards && flood ? [flood.value[lang], METRIC_VERDICTS[hazards.verdict][lang], ...other.map(m => m.label[lang])].join(' · ') : unknown,
      zoning: zoning?.value[lang] ?? unknown,
      separation: separation ? separationValue(separation, lang) : saved ? t('off') : unknown,
      substation: km === undefined ? unknown : `${km.toFixed(2)} km`,
      capacity: answer?.capacityKw === undefined ? unknown : `${answer.capacityKw.toLocaleString(lang)} kW`,
      energization: answer?.energizationDate ?? unknown,
      lines: answer?.lines?.toString() ?? unknown,
      answered: answer?.answeredOn ?? unknown,
      age: answerTiming(answer, ageMonths, lang),
      verdict: decision ? VERDICTS[decision.verdict][lang] : outcome ? t('error') : t('progress'),
    }
    const values: Partial<Record<Column, number | string | null>> = {
      hazard: hazards ? verdictOrder.indexOf(hazards.verdict) : null, zoning: zoning && zoning.verdict !== 'unknown' ? cells.zoning : null,
      separation: separation?.nearestM ?? null, substation: km ?? null, capacity: answer?.capacityKw ?? null, lines: answer?.lines ?? null,
      energization: answer?.energizationDate ?? null, answered: answer?.answeredOn ?? null, age: answerAge(answer?.answeredOn, ageMonths).months,
      verdict: decision ? verdictOrder.indexOf(decision.verdict) : null,
    }
    const problem = outcome && 'issue' in outcome ? row.issues.length ? row.issues.map(key => issueLabels[key][lang]).join(' · ') : outcome.issue[lang] : ''
    return { row, saved, cells, values, status, decision, problem }
  }).filter(entry => (filter === 'all' || entry.status === filter)
    && `${entry.cells.candidate} ${location(entry.row)}`.normalize('NFKC').toLocaleLowerCase(lang).includes(query.trim().normalize('NFKC').toLocaleLowerCase(lang)))
  if (results && sort) results.sort((a, b) => {
    const key = sort.column
    const left = key in a.values ? a.values[key] : a.cells[key]
    const right = key in b.values ? b.values[key] : b.cells[key]
    if (left == null || right == null) return Number(left == null) - Number(right == null)
    const comparison = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), lang, { numeric: true })
    return sort.ascending ? comparison : -comparison
  })
  const exportColumns = ['hazard', 'zoning', 'separation', 'substation', 'age', 'verdict'] as const
  const headers = Object.values(bulkHeaders).map(header => header[lang])
  const count = outcomes?.filter(Boolean).length ?? 0
  const savedCount = outcomes?.filter(outcome => outcome && 'saved' in outcome).length ?? 0

  if (!open) return null
  return <Modal title={tr('bulkImport', lang)} lang={lang} onClose={close} className="comparison-dialog bulk-dialog">
    <div className="dialog-content">
      {preferenceError && <p role="alert">{t('preferenceError')}</p>}
      {!outcomes ? <>
        <div className="bulk-tools">
          <label className="bulk-file">{t('file')} <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={reading} onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void readFile(file)
          }} /></label>
          <button className="button secondary" onClick={() => downloadCsv(spreadsheet([headers]), 'pikasite-import-template.csv')}>{t('template')}</button>
        </div>
        <label className="bulk-input">{t('input')}<textarea rows={5} disabled={reading} placeholder={t('format')} value={input.value} onChange={event => {
          setFileError(undefined)
          setInput({ value: event.target.value, format: input.format })
        }} /></label>
        {reading && <p role="status">{tr('loadingView', lang)}</p>}
        {fileError && <p className="bulk-error" role="alert">{t(fileError)}</p>}
        {issue && <p className="bulk-error" role="alert">{t(issue)}</p>}
        <details className="bulk-settings"><summary>{t('settings')}</summary>
          <div className="bulk-tools">
            <label>{t('ageLimit')} <input type="number" min={0} max={120} step={1} value={months} onChange={event => setMonths(event.target.value)} /></label>
            <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> {separationTitle[lang]}</label>
            {enabled && <label>{text('住宅との最小距離 (m)', 'Minimum distance to residences (m)')[lang]} <input type="number" min={1} max={maxSeparationM} step={1} value={minimum} onChange={event => setMinimum(event.target.value)} /></label>}
          </div>
        </details>
        {!validSettings && <p role="alert">{t('preferenceInvalid')}</p>}
        {!!rows.length && <>
          <div className="bulk-tools"><h3>{t('preview')} · {eligible}/{rows.length}</h3><button className="button primary" disabled={!eligible || !validSettings || reading || !!fileError} onClick={() => void run()}>{t('run')}</button></div>
          <div className="bulk-table-wrap"><table className="bulk-preview" aria-label={t('preview')}><thead><tr>{[t('number'), ...headers, t('issues')].map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.line}><th scope="row">{row.line}</th>{previewValues(row).map((value, i) => <td key={i}>{value}</td>)}<td className="bulk-error">{row.issues.map(key => issueLabels[key][lang]).join(' · ')}</td></tr>)}</tbody>
          </table></div>
        </>}
      </> : <>
        <div className="bulk-tools">
          <p role="status">{cancelled ? t('cancelled') : running ? t('progress') : t('finished')} · {count}/{rows.length} · {t('saved')} {savedCount}</p>
          {running ? <button className="button secondary" onClick={() => controller.current?.abort()}>{t('cancel')}</button> : <button className="button secondary" onClick={reset}>{t('new')}</button>}
        </div>
        {running && <progress value={count} max={rows.length} aria-label={t('progress')} />}
        <div className="bulk-tools">
          <input type="search" aria-label={t('search')} placeholder={t('search')} value={query} onChange={event => setQuery(event.target.value)} />
          <select aria-label={t('filter')} value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="all">{t('all')}</option>{verdictOrder.map(verdict => <option key={verdict} value={verdict}>{VERDICTS[verdict][lang]}</option>)}<option value="error">{t('error')}</option>
          </select>
          <button className="button secondary" disabled={running || !results?.length} onClick={() => downloadCsv(spreadsheet([
            [t('number'), ...headers, ...exportColumns.map(key => headings[key][lang]), t('issues'), tr('boundaryBasis', lang)],
            ...(results ?? []).map(({ row, saved, cells, decision, problem }) => [String(row.line), ...previewValues(row).map(value => value || unknown),
              ...exportColumns.map(key => key === 'verdict' && decision && decision.label !== cells.verdict ? `${cells.verdict} · ${decision.label}` : cells[key]),
              problem, saved?.site.boundaryBasis?.[lang] ?? unknown]),
          ]), 'pikasite-bulk-results.csv')}>{t('export')}</button>
        </div>
        <div className="bulk-table-wrap"><table className="bulk-results" aria-label={t('results')}><thead><tr>{columns.map(column => <th scope="col" key={column} aria-sort={sort?.column === column ? sort.ascending ? 'ascending' : 'descending' : undefined}>
          <button onClick={() => setSort({ column, ascending: sort?.column !== column || !sort.ascending })}>{headings[column][lang]}{sort?.column === column && (sort.ascending ? ' ↑' : ' ↓')}</button>
        </th>)}</tr></thead>
          <tbody>{results?.map(({ row, saved, cells, status, decision, problem }) => <tr key={row.line} onClick={saved && !running ? () => onOpen(saved) : undefined} className={saved && !running ? 'bulk-saved' : undefined}>
            <th scope="row" title={saved?.site.boundaryBasis?.[lang]}>{saved && !running ? <button onClick={event => { event.stopPropagation(); onOpen(saved) }}>{cells.candidate}</button> : cells.candidate}
              {row.name && <small>{location(row)}</small>}{saved && !saved.site.registryParts?.length && <small>{text('仮区画', 'Provisional parcel')[lang]}</small>}</th>
            {columns.slice(1, -1).map(key => <td key={key}>{cells[key]}</td>)}
            <td><strong className={'bulk-verdict ' + status}>{cells.verdict}</strong>{problem && <small className="bulk-error">{problem}</small>}
              {decision && decision.label !== cells.verdict && <small>{decision.label}</small>}</td>
          </tr>)}</tbody>
        </table></div>
        {!results?.length && <p>{t('empty')}</p>}
      </>}
    </div>
  </Modal>
}
