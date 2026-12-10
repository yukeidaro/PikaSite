import { centroid } from '@turf/turf'
import { sitePlace } from './addressLots'
import type { SurveyRow } from './deliverable'
import type { Inquiry } from './inquiries'
import { printedContact } from '../components/InquirySources'
import { text, type Evaluation, type InquiryRecords, type Lang, type Site } from '../types'

export type Sender = { company: string; name: string; phone: string }
export type OfficeMail = {
  id: string
  office: string
  rows: { no: number; label: string; status: SurveyRow['status'] }[]
  /** True when at least one row still needs the office (not only public data). */
  needed: boolean
  to: string
  /** Where the prefilled address was printed, when it came from published data. */
  toSource?: string
  officePage?: string
  subject: string
  body: string
}

const EMAIL = /^[\w.%+-]+@[\w.-]+\.[a-z]{2,}$/i
/** One or more addresses separated by commas; no display names, no line breaks. */
export function validRecipients(value: string) {
  const list = value.split(/[,、]/).map(v => v.trim()).filter(Boolean)
  return list.length > 0 && list.every(v => EMAIL.test(v))
}

const pad = (n: number) => String(n).padStart(2, '0')
const t = (lang: Lang) => (ja: string, en: string) => text(ja, en)[lang]

function signature(sender: Sender, lang: Lang) {
  const lines = [sender.company, sender.name, sender.phone && t(lang)('電話：', 'Phone: ') + sender.phone].map(v => v?.trim()).filter(Boolean)
  return lines.length ? lines.join('\n') : t(lang)('（差出人の会社名・氏名を入れてください）', '(Add your company and name)')
}

export function officeMailBody(item: Inquiry, rows: OfficeMail['rows'], site: Site, result: Evaluation, sender: Sender, lang: Lang) {
  const tt = t(lang)
  const [lon, lat] = centroid(site.polygon).geometry.coordinates
  const who = [sender.company, sender.name].map(v => v.trim()).filter(Boolean).join(lang === 'ja' ? 'の' : ', ')
  const intro = who
    ? tt(`${who}と申します。`, `My name is ${who}.`)
    : tt('突然のご連絡失礼いたします。', 'I am writing with a short question.')
  const questions = item.questions.map((q, i) => `${i + 1}. ${q[lang]}`).join('\n')
  const items = rows.map(r => `${pad(r.no)} ${r.label}`).join(tt('、', ', '))
  return [
    tt(`${item.office.ja} ご担当者様`, `Dear ${item.office.en}`),
    '',
    intro,
    tt('下記の土地について、事前に確認させていただきたく、ご連絡いたしました。', 'I would like to check the following points about the land below in advance.'),
    '',
    tt('■ 対象地', '■ Site'),
    tt('所在・地番：', 'Address and lot: ') + sitePlace(site, lang),
    tt('位置（緯度・経度）：', 'Location (lat, lon): ') + `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
    tt('地図：', 'Map: ') + `https://maps.gsi.go.jp/#17/${lat.toFixed(5)}/${lon.toFixed(5)}/`,
    tt('面積：図上 約', 'Area: about ') + Math.round(result.areaM2).toLocaleString('ja-JP') + tt(' ㎡', ' m² on the map'),
    '',
    tt(`■ 確認させていただきたいこと（${items}）`, `■ Questions (${items})`),
    questions,
    '',
    tt('計画はまだ検討の段階です。お手数ですが、メールでご回答いただけますと幸いです。電話でのご説明のほうがよろしければ、その旨お知らせください。', 'The plan is still at an early stage. A reply by email would be very helpful; if a phone call is easier, please let me know.'),
    '',
    tt('よろしくお願いいたします。', 'Thank you very much.'),
    '',
    signature(sender, lang),
  ].join('\n')
}

export function officeMailSubject(item: Inquiry, site: Site, lang: Lang) {
  return t(lang)(`【事前確認のお願い】${sitePlace(site, lang)}（${item.topic.ja}）`, `Preliminary question: ${sitePlace(site, lang)} (${item.topic.en})`)
}

/** One email per office, built from the survey rows that office answers. Answered rows are left out. */
export function officeMails(site: Site, result: Evaluation, rows: SurveyRow[], items: Inquiry[], records: InquiryRecords, sender: Sender, lang: Lang): OfficeMail[] {
  const mails: OfficeMail[] = []
  for (const item of items) {
    const open = rows.filter(r => r.inquiryId === item.id && r.status !== 'answered')
    if (!open.length || records[item.id]?.status === 'answered') continue
    const mailRows = open.map(r => ({ no: r.no, label: r.label, status: r.status }))
    const printed = printedContact(item.official, 'email')
    mails.push({
      id: item.id,
      office: item.office[lang],
      rows: mailRows,
      needed: open.some(r => r.status === 'ask' || r.status === 'partial'),
      to: printed?.value ?? '',
      toSource: printed?.source.url,
      officePage: item.official?.url,
      subject: officeMailSubject(item, site, lang),
      body: officeMailBody(item, mailRows, site, result, sender, lang),
    })
  }
  return mails
}

function utf8Base64(value: string) {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()
/** RFC 2822 message as Gmail's API wants it (base64url). Header values cannot carry line breaks. */
export function gmailRaw({ to, subject, body }: { to: string; subject: string; body: string }) {
  const encoded = utf8Base64(body.replace(/\r?\n/g, '\r\n')).replace(/.{1,76}/g, '$&\r\n')
  const headers = [
    ...(oneLine(to) ? ['To: ' + oneLine(to).split(/[,、]/).map(v => v.trim()).filter(Boolean).join(', ')] : []),
    'Subject: =?UTF-8?B?' + utf8Base64(oneLine(subject)) + '?=',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ]
  const message = headers.join('\r\n') + '\r\n\r\n' + encoded
  return utf8Base64(message).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
