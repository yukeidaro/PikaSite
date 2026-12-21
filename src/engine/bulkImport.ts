import { answerDate } from './powerAnswer'
import { text, type PoleNumbers, type PowerAnswer } from '../types'
import { MAX_BULK_BYTES } from '../config'

export const MAX_BULK_ROWS = 100
export const bulkHeaders = {
  name: text('候補地名', 'Candidate name'),
  address: text('所在地', 'Address'),
  lot: text('地番', 'Lot number'),
  capacity: text('回答容量（kW）', 'Answered capacity (kW)'),
  energization: text('最短受電時期', 'Earliest energization date'),
  utility: text('回答元の電力会社', 'Answering utility'),
  answered: text('回答日', 'Answer date'),
  lines: text('回線数', 'Line count'),
  pole1: text('電柱番号（1回線目）', 'Pole number (line 1)'),
  pole2: text('電柱番号（2回線目）', 'Pole number (line 2)'),
  notes: text('備考', 'Notes'),
}
type Field = keyof typeof bulkHeaders
const aliases: Record<Field, string[]> = {
  name: ['name', 'site name', 'candidate', '名称', '候補名', '物件名'],
  address: ['address or lot', 'address/lot', 'location', 'site address', '住所', '住所または地番', '所在地・地番', '住所・地番'],
  lot: ['lot', 'parcel', 'parcel number', '地番・筆番号', '筆番号'],
  capacity: ['capacity', 'offered capacity', 'power capacity answered', 'power capacity', 'answer capacity', '回答容量', '受電可能容量', '受電容量', '電力容量', '回答電力', '電力回答容量', '容量'],
  energization: ['energization', 'energization date', 'earliest energization', 'power date', '最短受電日', '受電可能日', '受電時期', '受電開始日', '供給開始日', '受電日'],
  utility: ['utility', 'power utility', '電力会社', '回答元', '回答電力会社', '一般送配電事業者'],
  answered: ['answered on', 'date of answer', 'reply date', 'utility answer date', '回答年月日', '電力回答日'],
  lines: ['lines', 'number of lines', 'number of lines answered', 'circuits', '回答回線数', '供給回線数', '引込回線数'],
  pole1: ['pole 1', 'line 1 pole', 'pole number 1', '電柱番号1', '1回線目の電柱番号', '本線電柱番号'],
  pole2: ['pole 2', 'line 2 pole', 'pole number 2', '電柱番号2', '2回線目の電柱番号', '予備線電柱番号'],
  notes: ['note', 'remarks', 'memo', 'メモ', '特記事項'],
}
const fields = Object.keys(bulkHeaders) as Field[]
const keyOf = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s_()[\]/・:‐–—-]+/g, '')
const headers = new Map(fields.flatMap(field => [...Object.values(bulkHeaders[field]), ...aliases[field]].map(label => [keyOf(label), field] as const)))
function column(label: string) {
  const key = keyOf(label).replace(/メガワット$/, 'mw').replace(/キロワット$/, 'kw')
  const unit = key.endsWith('mw') ? 'mw' : 'kw'
  const field = headers.get(key) ?? headers.get(key.replace(/[km]w$/, ''))
  return { field, unit }
}

export type BulkIssue = 'location' | 'columns' | 'quoting' | 'capacity' | 'energization' | 'answered' | 'futureAnswer' | 'lines' | 'pole2'
export type BulkRow = { line: number; name: string; address: string; lot: string; notes: string; powerAnswer?: PowerAnswer; poleNumbers?: PoleNumbers; issues: BulkIssue[] }
type RecordRow = { line: number; cells: string[]; malformed?: boolean }
type Format = 'csv' | 'tsv'

function delimited(input: string, delimiter: string): RecordRow[] {
  const rows: RecordRow[] = []
  let cells: string[] = [], value = '', quoted = false, afterQuote = false, malformed = false, line = 1, start = 1
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] ?? '\n'
    if (c === '"' && (quoted || !afterQuote && !value.trim())) {
      if (quoted && input[i + 1] === '"') { value += '"'; i++; continue }
      quoted = !quoted
      afterQuote = !quoted
      if (quoted) value = ''
      continue
    }
    if (c === '\n' && quoted && i < input.length) { value += c; line++; continue }
    if (c === '\n' && (!quoted || i === input.length)) {
      cells.push(value.trim())
      if (cells.some(Boolean) || malformed || quoted) rows.push({ line: start, cells, malformed: malformed || quoted })
      cells = []; value = ''; malformed = false; afterQuote = false; start = ++line
    } else if (c === delimiter && !quoted) {
      cells.push(value.trim()); value = ''; afterQuote = false
    } else {
      if (!quoted && (c === '"' || afterQuote && c.trim())) malformed = true
      value += c
    }
  }
  return rows
}

const amountPattern = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`
const capacityPattern = new RegExp(`^(${amountPattern})\\s*(MW|kW|メガワット|キロワット)?$`, 'i')
function capacityKw(input: string, unit: string) {
  const match = input.normalize('NFKC').match(capacityPattern)
  if (!match) return
  const value = Number(match[1].replaceAll(',', '') + (/^(mw|メガワット)$/i.test(match[2] ?? unit) ? 'e3' : ''))
  return Number.isFinite(value) && value >= 0 ? value : undefined
}

// Without headers, sheets and pasted PDF columns start with location, then follow template order.
const positional: Field[] = ['address', 'capacity', 'energization', 'utility', 'answered', 'lines', 'pole1', 'pole2', 'notes']
const explicitCapacity = new RegExp(`(?:^|\\s)(${amountPattern}\\s*(?:MW|kW|メガワット|キロワット))(?=\\s|$)`, 'i')
const inlineFields = /(?:^|[\s|｜])(最短受電時期|最短受電日|受電日|受電時期|回答日|電力会社|回答元|回線数|電柱番号[12]|備考|名称|候補地名|容量|回答容量|地番|住所|所在地|energization|answer date|utility|lines|pole [12]|notes|name|capacity|lot|address)\s*:/gi
function freeLine(input: string) {
  const value = input.replace(/[０-９Ａ-Ｚａ-ｚ．，：\u3000]/g, c => c.normalize('NFKC'))
  const pieces = input.split(/\s*[|｜]\s*|[ \u3000]{2,}/)
  const named = [...value.matchAll(inlineFields)]
  if (named.length) {
    const data: Partial<Record<Field, string>> = { address: input.slice(0, named[0].index).replace(/[ |｜]+$/, '').trim() }
    for (const [i, match] of named.entries()) {
      const field = column(match[1]).field
      if (field) data[field] = input.slice(match.index + match[0].length, named[i + 1]?.index).replace(/[ |｜]+$/, '').trim()
    }
    return data
  }
  if (pieces.length > 1) return Object.fromEntries(positional.map((field, i) => [field, (field === 'notes' ? pieces.slice(i).join(' ') : pieces[i])?.trim()]))
  const cap = explicitCapacity.exec(value)
  if (!cap?.index) return { address: input }
  const end = cap.index + cap[0].length
  const rest = input.slice(end).trim()
  const [date, ...notes] = rest.split(/\s+/)
  return { address: input.slice(0, cap.index).trim(), capacity: cap[1],
    ...(date && answerDate(date, true) ? { energization: date, notes: notes.join(' ') } : { notes: rest }) }
}

export function parseBulkInput(raw: string, today: string, format?: Format): { rows: BulkRow[]; issue?: 'size' | 'limit' | 'header' } {
  if (new TextEncoder().encode(raw).length > MAX_BULK_BYTES) return { rows: [], issue: 'size' }
  const input = raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  const first = input.trimStart().split('\n', 1)[0]
  let rows: RecordRow[] | undefined
  if (format === 'tsv' || !format && first.includes('\t')) rows = delimited(input, '\t')
  else if (format === 'csv' || first.includes(',')) {
    const csv = delimited(input, ',')
    if (format || csv[0]?.cells.some(label => column(label).field)) rows = csv
  }
  const records: RecordRow[] = rows ?? input.split('\n').flatMap((value, index) => value.trim() ? [{ line: index + 1, cells: [value.trim()] }] : [])
  const columns = records[0]?.cells.map(column)
  const mapped = columns?.flatMap(({ field }) => field ?? []) ?? []
  const hasLocation = mapped.some(f => f === 'address' || f === 'lot')
  const hasHeader = hasLocation || mapped.length > 1 || !!rows && !!mapped.length && columns?.length === 1
  if (hasHeader && (!hasLocation || new Set(mapped).size !== mapped.length || records[0].malformed)) {
    return { rows: [], issue: 'header' }
  }
  const dataRows = hasHeader ? records.slice(1) : records
  if (dataRows.length > MAX_BULK_ROWS) return { rows: [], issue: 'limit' }
  const mapping = hasHeader ? columns! : positional.map(field => ({ field, unit: 'kw' }))
  const unit = mapping.find(c => c.field === 'capacity')?.unit ?? 'kw'
  return { rows: dataRows.map(({ line, cells, malformed }) => {
    const data: Partial<Record<Field, string>> = rows || hasHeader
      ? Object.fromEntries(mapping.flatMap(({ field }, i) => field ? [[field, cells[i]]] : []))
      : freeLine(cells[0])
    const { name = '', address = '', lot = '', notes = '', pole1, pole2 } = data
    const issues: BulkIssue[] = []
    if (!address && !lot) issues.push('location')
    if (malformed) issues.push('quoting')
    if (rows && cells.slice(mapping.length).some(Boolean)) issues.push('columns')
    const capacity = data.capacity ? capacityKw(data.capacity, unit) : undefined
    if (data.capacity && capacity === undefined) issues.push('capacity')
    const energizationDate = data.energization ? answerDate(data.energization, true) : undefined
    if (data.energization && !energizationDate) issues.push('energization')
    const answeredOn = data.answered ? answerDate(data.answered) : undefined
    if (data.answered && !answeredOn) issues.push('answered')
    if (answeredOn && answeredOn > today) issues.push('futureAnswer')
    const linesInput = data.lines?.normalize('NFKC').toLowerCase().match(/^([12一二])\s*(?:回線|本|lines?)?$/)?.[1]
    const lines: PowerAnswer['lines'] = linesInput === '1' || linesInput === '一' ? 1 : linesInput ? 2 : undefined
    if (data.lines && !lines) issues.push('lines')
    if (lines === 1 && pole2) issues.push('pole2')
    const powerAnswer = capacity !== undefined || energizationDate || data.utility || answeredOn || lines
      ? { capacityKw: capacity, energizationDate, utility: data.utility || undefined, answeredOn, lines } : undefined
    return { line, name, address, lot, notes, powerAnswer, poleNumbers: pole1 || pole2 ? { line1: pole1 || undefined, line2: pole2 || undefined } : undefined, issues }
  }) }
}
