import { describe, expect, it } from 'vitest'
import { ownerNotice, SENDER, welcomeMessage } from '../../supabase/functions/pikasite-welcome/message'

describe('the welcome email', () => {
  it('thanks the person, says who is writing, and says how to stop further emails', () => {
    const ja = welcomeMessage('ja')
    expect(ja.subject).toBe('PikaSite にご登録いただきありがとうございます')
    expect(ja.text).toContain('株式会社Jin AI の浅野 悠です')
    expect(ja.text).toContain('不要な場合は、このメールにご返信ください')
    const en = welcomeMessage('en')
    expect(en.subject).toBe('Thank you for signing up to PikaSite')
    expect(en.text).toContain('If you would rather not receive these, just reply to this email.')
  })
  it('is fixed text: the same for everyone, with no placeholder left in it', () => {
    for (const lang of ['ja', 'en'] as const) {
      expect(welcomeMessage(lang)).toEqual(welcomeMessage(lang))
      expect(welcomeMessage(lang).text).not.toMatch(/undefined|null|\{|\}|<|>/)
    }
    expect(SENDER.address).toBe('hello@jinai.md')
  })
  it('tells the owner who signed up, in Japan time', () => {
    const notice = ownerNotice([{ email: 'a@example.invalid', signedUp: '2026-12-13T00:30:00Z' }, { email: 'b@example.invalid', signedUp: '2026-12-13T15:05:00Z' }])
    expect(notice.subject).toBe('PikaSite に新しい登録が 2 件ありました')
    expect(notice.text).toContain('・a@example.invalid（登録 2026/12/13 9:30）')
    expect(notice.text).toContain('・b@example.invalid（登録 2026/12/14 0:05）')
  })
})
