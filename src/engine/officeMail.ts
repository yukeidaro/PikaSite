import { waterQuestion } from './mapCheck'
import { surveyOffices } from './phoneInquiry'
import { centroid } from '@turf/turf'
import { hasRecordedAnswer, remaining } from './inquiryAnswers'
import { sitePlace } from './addressLots'
import type { SurveyRow } from './deliverable'
import type { Inquiry } from './inquiries'
import { printedContact } from '../components/InquirySources'
export { gmailRaw, validRecipients } from './mailFormat'
import { text, type Evaluation, type InquiryRecords, type Lang, type Site } from '../types'

export type Sender = { company: string; name: string; phone: string }
export type OfficeMail = {
  /** Keys the edited text and the sent mark. A follow-up gets its own, so the first email's text and mark do not carry over. */
  id: string
  inquiryId: string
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

const t = (lang: Lang) => (ja: string, en: string) => text(ja, en)[lang]

function signature(sender: Sender, lang: Lang) {
  const lines = [sender.company, sender.name, sender.phone && t(lang)('電話：', 'Phone: ') + sender.phone].map(v => v?.trim()).filter(Boolean)
  return lines.length ? lines.join('\n') : t(lang)('（差出人の会社名・氏名を入れてください）', '(Add your company and name)')
}

export function officeMailBody(item: Inquiry, rows: OfficeMail['rows'], site: Site, result: Evaluation, sender: Sender, lang: Lang, followUp = false) {
  const tt = t(lang)
  const [lon, lat] = centroid(site.polygon).geometry.coordinates
  const who = [sender.company, sender.name].map(v => v.trim()).filter(Boolean).join(lang === 'ja' ? 'の' : ', ')
  const intro = (followUp ? tt('先日はご回答をいただき、ありがとうございました。', 'Thank you for your earlier reply.') : tt('突然のご連絡失礼いたします。', 'I am writing with a short question.')) + (who ? tt(`\n${who}と申します。`, ` My name is ${who}.`) : '')
  const questions = item.questions.map((q, i) => `${i + 1}. ${q[lang]}`).join('\n')
  const items = rows.map(r => r.label).join(tt('、', ', '))
  return [
    tt(`${item.office.ja} ご担当者様`, `Dear ${item.office.en}`),
    '',
    intro,
    followUp ? tt('下記の土地について、まだ確認できていない点を追加で教えていただきたく、ご連絡いたしました。', 'I would like to ask about the points still open for the land below.')
      : tt('下記の土地でデータセンターの建設を検討しており、事前に確認させていただきたく、ご連絡いたしました。', 'We are considering building a data center on the land below, and I would like to check the following points in advance.'),
    '',
    tt('■ 対象地', '■ Site'),
    tt('所在・地番：', 'Address and lot: ') + sitePlace(site, lang),
    tt('位置（緯度・経度）：', 'Location (lat, lon): ') + `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
    tt('地図：', 'Map: ') + `https://maps.gsi.go.jp/#17/${lat.toFixed(5)}/${lon.toFixed(5)}/`,
    tt('面積：図上 約', 'Area: about ') + Math.round(result.areaM2).toLocaleString('ja-JP') + tt(' ㎡', ' m² on the map'),
    '',
    tt('■ 確認させていただきたいこと', '■ Questions'),
    ...(items ? [tt('対象項目：', 'Topics: ') + items] : []),
    questions,
    '',
    tt('計画はまだ検討の段階です。お手数ですが、メールでご回答いただけますと幸いです。電話でのご説明のほうがよろしければ、その旨お知らせください。', 'The plan is still at an early stage. A reply by email would be very helpful; if a phone call is easier, please let me know.'),
    '',
    tt('お忙しいところ恐れ入りますが、何卒よろしくお願いいたします。', 'Thank you very much for your time.'),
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
    const record = records[item.id]
    const followUp = hasRecordedAnswer(record) && !record?.beforeBoundary
    const asked = remaining(item, record)
    // A partly answered office is asked again for what is left: open survey rows, or questions it has not answered.
    if (!open.length && asked === item) continue
    const water = item.id==='services' && record?.mapCheck?.water
    const questions = water ? asked.questions.flatMap(q=>{
      if (q.ja!==surveyOffices.services.questions[0].ja) return [q]
      const ja = waterQuestion(water,'ja')
      return ja ? [text(ja,waterQuestion(water,'en'))] : []
    }) : asked.questions
    if (!questions.length) continue
    const mailRows = open.map(r => ({ no: r.no, label: r.label, status: r.status }))
    const printed = printedContact(item.official, 'email')
    mails.push({
      id: followUp ? `${item.id}:${record?.date}` : item.id,
      inquiryId: item.id,
      office: item.office[lang],
      rows: mailRows,
      needed: open.some(r => r.status === 'ask' || r.status === 'partial'),
      to: printed?.value ?? '',
      toSource: printed?.source.url,
      officePage: item.official?.url,
      subject: officeMailSubject(item, site, lang),
      body: officeMailBody({...asked,questions}, mailRows, site, result, sender, lang, followUp),
    })
  }
  return mails
}
