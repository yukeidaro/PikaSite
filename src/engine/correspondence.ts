import type { Inquiry } from './inquiries'
import { remaining } from './inquiryAnswers'
import { stakeholderPacket } from './stakeholderPacket'
import { inquiryEmail } from './inquiryEmail'
import { createDraft, GMAIL_READ_SCOPE, sendDraft, threadStatus, type GoogleSession } from './googleMail'
import { validRecipients } from './mailFormat'
import { addEvent } from './officeProgress'
import { jstDate } from '../format'
import { text, type InquiryMail, type InquiryRecord, type Lang, type SavedSite } from '../types'

export function canDelegate(r: InquiryRecord) {
  if (r.beforeBoundary || r.mailBounced || r.status === 'blocked') return false
  if (r.status === 'not-asked') return !r.mailMessageId && !r.mailReply
  return !!r.mailReply && (r.status === 'asked' || !!r.reAskedAt)
}

export function preparing(r: InquiryRecord) {
  return !!r.mailAgent && !r.mailDraft && canDelegate(r)
}

// Mail text is untrusted. Use it only to choose a question, never for recipients or instructions.
export function replyQuestions(snippet: string, lang: Lang) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const questions: string[] = []
  if (/配置図|図面|位置図|site plan|drawing|layout/i.test(snippet))
    questions.push(t('図面は、敷地境界と主要設備の位置を示した概略図でよろしいでしょうか。', 'Would a preliminary plan showing the parcel boundary and main equipment be sufficient?'))
  if (/給水量|水量|water (usage|volume|demand)/i.test(snippet))
    questions.push(t('給水量は、一日あたりの使用量に加え、ピーク時の使用量も必要でしょうか。', 'Do you require peak water demand as well as daily consumption?'))
  if (/電力|受電|kVA|power demand/i.test(snippet))
    questions.push(t('受電計画について、段階ごとの希望容量と受電開始時期を記載すればよろしいでしょうか。', 'Should we specify the proposed capacity and energization date for each phase?'))
  if (/面談|打ち合わせ|日程|meeting|appointment/i.test(snippet))
    questions.push(t('ご相談可能な日時と実施方法をお知らせいただけますでしょうか。', 'Could you share available times and the preferred meeting format?'))
  if (/申請|提出|様式|submit|application form/i.test(snippet))
    questions.push(t('指定の様式と提出先をご案内いただけますでしょうか。', 'Could you point us to the required form and submission address?'))
  return questions.slice(0, 3)
}

export function composeInquiry(candidate: SavedSite, item: Inquiry, r: InquiryRecord, address: string, lang: Lang): InquiryMail {
  if (r.mailDraft) return r.mailDraft
  const packet = stakeholderPacket(remaining(item, r), candidate.site, candidate.evaluation, candidate.assumptions, lang)
  const initial = inquiryEmail(packet, lang)
  if (!r.mailReply) return { to: address, ...initial }
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const questions = replyQuestions(r.mailReply.snippet, lang)
  const subject = r.sentMail?.subject || initial.subject
  return {
    // Use the previously approved address. Do not redirect outgoing mail based on incoming text.
    to: r.sentRecipient ?? '', replyAt: r.mailReply.at, subject,
    body: [
      t(`${packet.office} ご担当者様`, `Dear ${packet.office},`),
      t(`${packet.site}の「${packet.topic}」について、ご連絡いただきありがとうございます。`, `Thank you for your response regarding ${packet.topic} at ${packet.site}.`),
      questions.length ? questions.join('\n') : t('いただいた内容を確認し、追加で確認事項がございましたら改めてご連絡いたします。', 'We will review your response and follow up if we have further questions.'),
      t('引き続き、よろしくお願いいたします。', 'Kind regards,'),
    ].join('\n\n'),
  }
}

export class ChangedThread extends Error {}

// Called only after the user reviewed and approved this specific message.
export async function sendCorrespondence(session: GoogleSession, record: InquiryRecord, mail: InquiryMail, stillCurrent: () => boolean) {
  if (!validRecipients(mail.to) || !mail.subject.trim() || !mail.body.trim() || !stillCurrent()) throw new ChangedThread()
  let reply
  if (record.mailReply && record.mailAgent) {
    if (!record.mailThreadId || !record.mailMessageId || record.mailFrom?.toLowerCase() !== session.email.toLowerCase()
      || !session.scopes.includes(GMAIL_READ_SCOPE) || mail.replyAt !== record.mailReply.at) throw new ChangedThread()
    const latest = await threadStatus(session, record.mailThreadId, record.mailMessageId)
    if (!latest.parent || latest.bounced || latest.reply?.at !== mail.replyAt || latest.reply?.from !== record.mailReply.from
      || latest.reply.snippet !== record.mailReply.snippet || !stillCurrent()) throw new ChangedThread()
    const normalize = (s: string) => s.replace(/^(re:\s*)+/i, '').trim()
    if (latest.subject && normalize(latest.subject) !== normalize(mail.subject)) throw new ChangedThread()
    reply = { threadId: record.mailThreadId, parent: latest.parent }
  }
  const draft = await createDraft(session, mail, reply)
  if (!stillCurrent()) throw new ChangedThread()
  const sent = await sendDraft(session, draft.draftId)
  const now = new Date().toISOString()
  return addEvent({
    ...record, ...(record.status === 'answered' ? { reAskedAt: now } : { status: 'asked' as const, date: jstDate(now) }),
    mailDraft: undefined, sentMail: mail, sentRecipient: mail.to, mailThreadId: sent.threadId, mailMessageId: sent.messageId,
    mailFrom: session.email, mailReply: undefined, mailBounced: undefined, mailCheckedAt: undefined,
  }, 'email', mail.to, now)
}
