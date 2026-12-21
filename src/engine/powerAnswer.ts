import { jstDate } from '../format'
import { text, type Lang, type PowerAnswer } from '../types'

export const defaultAnswerMonths = 6
export const answerOnFile = text('回答あり・再確認', 'Answer on file — reconfirm')
export const reconfirmPower = text('前回の回答容量・受電時期・回線数が現在も有効か、未回答項目と工事費負担金の見込みも含めて再確認をお願いします。',
  'Please reconfirm whether the previously offered capacity, energization date and line count still apply, and confirm any missing details and estimated contribution charge.')
export const oldAnswer = text('古い回答・再確認', 'Old answer — reconfirm')
export const unknownAnswer = text('不明・要確認', 'Unknown / confirm')
export const separationTitle = text('住宅との離隔（自主基準）', 'Residential separation (self-imposed)')

export function answerDate(input: string, allowMonth = false): string | undefined {
  const match = input.normalize('NFKC').trim().match(/^(\d{4})[-/.年](\d{1,2})(?:[-/.月](\d{1,2})日?|月)?$/)
  if (!match) return
  const [, year, month, day] = match
  if (+year < 1000 || +month < 1 || +month > 12 || !day && !allowMonth) return
  if (day && (+day < 1 || +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate())) return
  return `${year}-${month.padStart(2, '0')}${day ? '-' + day.padStart(2, '0') : ''}`
}

export function answerAge(answeredOn?: string, maxMonths = defaultAnswerMonths, today = jstDate(new Date().toISOString())) {
  if (!answeredOn || !answerDate(answeredOn) || answeredOn > today) return { months: null, stale: false }
  const [year, month, day] = answeredOn.split('-').map(Number)
  const [nowYear, nowMonth, nowDay] = today.split('-').map(Number)
  const monthDay = (y: number, m: number) => Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())
  const months = (nowYear - year) * 12 + nowMonth - month - Number(nowDay < monthDay(nowYear, nowMonth))
  const anniversary = new Date(Date.UTC(year, month - 1 + maxMonths, 1))
  anniversary.setUTCDate(monthDay(anniversary.getUTCFullYear(), anniversary.getUTCMonth() + 1))
  return { months, stale: today > anniversary.toISOString().slice(0, 10) }
}

export function answerTiming(answer: PowerAnswer | undefined, maxMonths: number | undefined, lang: Lang) {
  const { months, stale } = answerAge(answer?.answeredOn, maxMonths)
  return [months == null ? unknownAnswer[lang] : text(`${months}か月前`, `${months} mo ago`)[lang], stale && oldAnswer[lang]].filter(Boolean).join(' · ')
}

export function powerAnswerLabel(answer: PowerAnswer, lang: Lang) {
  const date = answer.answeredOn
  return [
    text(date ? `${date}付の電力会社回答（入力情報）` : '電力会社回答（入力情報・回答日不明）',
      date ? `Utility answer on ${date} (user-entered)` : 'Utility answer (user-entered; answer date unknown)')[lang],
    answer.utility,
    answer.beforeBoundary && text('変更前の区画への回答', 'Answer for the previous boundary')[lang],
  ].filter(Boolean).join(' · ')
}

export function powerAnswerValues(answer: PowerAnswer, lang: Lang) {
  const unknown = unknownAnswer[lang]
  return [
    `${text('受電可能容量', 'Offered capacity')[lang]}: ${answer.capacityKw == null ? unknown : `${answer.capacityKw.toLocaleString(lang)} kW`}`,
    `${text('最短受電時期', 'Earliest energization')[lang]}: ${answer.energizationDate ?? unknown}`,
    `${text('回線数', 'Lines')[lang]}: ${answer.lines ?? unknown}`,
  ].join(' · ')
}

export function powerAnswerSummary(answer: PowerAnswer, maxMonths: number | undefined, lang: Lang) {
  return [powerAnswerLabel(answer, lang), powerAnswerValues(answer, lang),
    answerAge(answer.answeredOn, maxMonths).stale ? oldAnswer[lang] : answerOnFile[lang]].join(' · ')
}
