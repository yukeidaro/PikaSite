import { describe, expect, it } from 'vitest'
import { gmailRaw, validRecipients } from './officeMail'

const decode = (raw: string) => {
  const binary = atob(raw.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)))
}
const b64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)))

describe('gmailRaw', () => {
  it('encodes a Japanese subject and body as UTF-8 MIME', () => {
    const message = decode(gmailRaw({ to: 'kakuu@example.invalid', subject: '【事前確認のお願い】架空町1-2', body: '架空町 ご担当者様\n\n確認させてください。' }))
    const [head, body] = message.split('\r\n\r\n')
    expect(head).toContain('To: kakuu@example.invalid')
    expect(head).toContain('Content-Type: text/plain; charset="UTF-8"')
    const subject = head.match(/Subject: =\?UTF-8\?B\?(.+)\?=/)![1]
    expect(b64(subject)).toBe('【事前確認のお願い】架空町1-2')
    expect(b64(body)).toBe('架空町 ご担当者様\r\n\r\n確認させてください。')
  })
  it('keeps line breaks out of headers so nothing can be injected', () => {
    const head = decode(gmailRaw({ to: 'a@example.invalid\r\nBcc: x@example.invalid', subject: 'a\nBcc: y@example.invalid', body: 'x' })).split('\r\n\r\n')[0]
    expect(head.split('\r\n').filter(line => line.startsWith('Bcc'))).toEqual([])
  })
  it('allows a draft without a recipient', () => {
    expect(decode(gmailRaw({ to: '', subject: 's', body: 'b' }))).not.toContain('To:')
  })
  it('is base64url without padding', () => {
    expect(gmailRaw({ to: '', subject: 'あ', body: 'い'.repeat(200) })).toMatch(/^[A-Za-z0-9_-]+$/)
  })
})

describe('validRecipients', () => {
  it('accepts one or more plain addresses', () => {
    expect(validRecipients('a@example.invalid')).toBe(true)
    expect(validRecipients('a@example.invalid, b@example.invalid')).toBe(true)
  })
  it('rejects empty, names and broken addresses', () => {
    expect(validRecipients('')).toBe(false)
    expect(validRecipients('架空町 <a@example.invalid>')).toBe(false)
    expect(validRecipients('a@')).toBe(false)
  })
})

import { surveyOffices } from './phoneInquiry'
import { officeMails } from './officeMail'
import type { SurveyRow } from './deliverable'
import { emptyRecord, type Inquiry } from './inquiries'
import type { Evaluation, Site } from '../types'

describe('officeMails', () => {
  const site = { id: 'kakuu', name: { ja: '架空町 用地', en: 'Kakuu site' }, addressText: '架空県架空町大字架空 1-2', location: { ja: '架空町', en: 'Kakuu' }, municipalityName: { ja: '架空町', en: 'Kakuu' }, polygon: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[140, 35], [140.001, 35], [140.001, 35.001], [140, 35]]] } } } as unknown as Site
  const result = { areaM2: 2345.6 } as Evaluation
  const row = (no: number, inquiryId: string, status: SurveyRow['status']) => ({ no, label: '項目' + no, inquiryId, status } as SurveyRow)
  const item = (id: string, office: string, email?: string) => ({ id, office: { ja: office, en: office }, topic: { ja: id, en: id }, questions: [{ ja: id + 'の質問ですか。', en: 'Q?' }],
    official: email ? { id, name: office, division: '', url: 'https://example.invalid/office', email, sources: [{ url: 'https://example.invalid/office', title: '', section: '', quotes: ['連絡先 ' + email], retrievedAt: '' }] } : undefined } as unknown as Inquiry)
  const sender = { company: '架空株式会社', name: '架空 太郎', phone: '' }
  it('keeps sewer and gas questions after checking water details',()=>{
    const service={...item('services','設備担当'),questions:surveyOffices.services.questions}
    const water={supplier:'架空町',main:'yes' as const,position:'北側',diameter:'',connection:'yes' as const}
    const services={...emptyRecord(),mapCheck:{date:'2026-12-19',memo:'',source:'台帳',water}}
    const body=()=>officeMails(site,result,[row(15,'services','ask')],[service],{services},sender,'ja')[0].body
    expect(body()).toContain('口径')
    expect(body()).not.toContain('本管の位置')
    water.diameter='150'
    expect(body()).not.toContain('口径')
    expect(body()).toContain('下水道の敷設')
    expect(body()).toContain('ガス管の位置')
  })
  it('groups rows per office, skips answered ones and prefills only published addresses', () => {
    const rows = [row(1, 'planning', 'estimate'), row(2, 'planning', 'ask'), row(7, 'heritage', 'ask'), row(11, 'hazards', 'estimate'), row(14, 'fiber', 'answered')]
    const items = [item('planning', '架空町 都市計画担当', 'toshi@example.invalid'), item('heritage', '架空町 教育委員会'), item('hazards', '架空町 防災担当'), item('fiber', '通信事業者')]
    const mails = officeMails(site, result, rows, items, {}, sender, 'ja')
    expect(mails.map(m => [m.id, m.rows.map(r => r.no), m.needed])).toEqual([['planning', [1, 2], true], ['heritage', [7], true], ['hazards', [11], false]])
    expect(mails[0].to).toBe('toshi@example.invalid')
    expect(mails[0].toSource).toBe('https://example.invalid/office')
    expect(mails[1].to).toBe('')
    expect(mails[0].body).toContain('架空株式会社の架空 太郎と申します。')
    expect(mails[0].body).toContain('1. planningの質問ですか。')
    expect(mails[0].body).toContain('突然のご連絡失礼いたします。\n架空株式会社の架空 太郎と申します。')
    expect(mails[0].body).toContain('対象項目：項目1、項目2')
    expect(mails[0].body).not.toMatch(/0[12] 項目/)
    expect(mails[0].body).toContain('約2,346 ㎡')
  })
  it('leaves out an office once every row it answers is answered', () => {
    const mails = officeMails(site, result, [row(7, 'heritage', 'answered')], [item('heritage', '架空町 教育委員会')], { heritage: { ...emptyRecord(), status: 'answered', answer: '包蔵地の外です。' } }, sender, 'ja')
    expect(mails).toEqual([])
  })
  it('asks a partly answered office again, for the open rows and unanswered questions only', () => {
    const planning = { ...item('planning', '架空町 都市計画担当'), questions: [{ ja: '用途地域は何ですか。', en: 'Zone?' }, { ja: '開発許可は必要ですか。', en: 'Permit?' }] }
    const record = { ...emptyRecord(), status: 'answered' as const, replies: [{ q: '用途地域は何ですか。', a: '市街化調整区域' }] }
    const [mail] = officeMails(site, result, [row(1, 'planning', 'answered'), row(2, 'planning', 'ask')], [planning], { planning: record }, sender, 'ja')
    expect(mail.rows.map(r => r.no)).toEqual([2])
    expect(mail.body).toContain('先日はご回答をいただき、ありがとうございました。')
    expect(mail.body).toContain('1. 開発許可は必要ですか。')
    expect(mail.body).not.toContain('用途地域は何ですか。')
    // Every row answered, one question still open: the office is still asked for that question.
    const [rest] = officeMails(site, result, [row(1, 'planning', 'answered')], [planning], { planning: record }, sender, 'ja')
    expect(rest.rows).toEqual([])
    expect(rest.body).not.toContain('対象項目：')
    expect(rest.body).toContain('1. 開発許可は必要ですか。')
  })
})
