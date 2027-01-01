import { describe, expect, it } from 'vitest'
import { area } from '@turf/turf'
import { DEFAULTS } from '../config'
import { text, type Evaluation, type InquiryRecord, type SavedSite, type Site } from '../types'
import { rectangle } from './geometry'
import { emptyRecord } from './inquiries'
import { createTestFit } from './layout'
import { addEvent, applyThreadStatus, checkLine, countProgress, evidenceText, isSplit, eventLabel, isOverdue, itemProgress, overallOutcome, progressCsv, siteProgress, siteStatus, todoReason, waitingDays, withHistory } from './officeProgress'
import { generateInquiries } from './inquiries'

const site = (id: string): Site => ({ id, name: text(id, id), location: text('千葉県印西市', 'Inzai, Chiba'), polygon: rectangle([140.12, 35.8], 600, 400) })
function evaluation(polygon: Site['polygon']): Evaluation {
  return {
    fit: createTestFit(polygon, DEFAULTS), score: 80, verdict: 'pass', completeness: 80, hazardCompleteness: 100,
    areaM2: area(polygon), evaluatedAt: '2026-12-05', knockouts: [], evidenceWarnings: [],
    nearest66: null, nearest154: null, nearestSupply: null, nearestLine: null, nearestDc: null,
    farmland: { state: 'unknown', areaM2: 0 }, earthworkLikely: false, categories: [],
  } as unknown as Evaluation
}
const candidate = (id: string, inquiries: SavedSite['inquiries']): SavedSite => {
  const parcel = site(id)
  return { site: parcel, assumptions: DEFAULTS, evaluation: evaluation(parcel.polygon), savedAt: '2026-12-10T00:00:00.000Z', inquiries }
}
const answered = (patch: Partial<InquiryRecord> = {}): InquiryRecord => ({ ...emptyRecord(), status: 'answered', date: '2026-12-10', answer: '回答あり', comparison: 'new_info', ...patch })
const TODAY = '2026-12-12'

describe('office check progress', () => {
  it('records a new email without recording an office answer or duplicating history', () => {
    const record = { ...emptyRecord(), status: 'asked' as const, answer: 'existing', outcome: 'ng' as const }
    const reply = { at: '2026-12-11T00:00:00.000Z', from: 'office@example.com', snippet: 'x'.repeat(350) }
    const status = { found: true, messages: 2, reply, bounced: true }
    const updated = applyThreadStatus(record, status, '2026-12-12T00:00:00.000Z')
    expect(updated).toMatchObject({ status: 'asked', answer: 'existing', outcome: 'ng', mailBounced: true, mailCheckedAt: '2026-12-12T00:00:00.000Z', mailReply: { ...reply, snippet: 'x'.repeat(300) } })
    expect(updated.history).toEqual([{ at: reply.at, kind: 'received', text: reply.from }])
    expect(eventLabel(updated.history![0], 'en')).toBe('Reply email received · office@example.com')
    expect(applyThreadStatus(updated, status, '2026-12-12T01:00:00.000Z').history).toHaveLength(1)
  })
  it('puts replies and bounces after overdue items and marks them stuck only while asked', () => {
    const entry = candidate('mail', {
      utility: { ...emptyRecord(), status: 'asked', dueDate: '2026-12-01' },
      planning: { ...emptyRecord(), status: 'asked', mailReply: { at: '2026-12-11T00:00:00Z', from: 'office', snippet: 'hello' } },
      development: { ...emptyRecord(), status: 'asked', mailBounced: true },
      fiber: { ...emptyRecord(), status: 'answered', mailBounced: true },
    })
    const progress = itemProgress(generateInquiries(entry.site, entry.evaluation, entry.assumptions), entry.inquiries, TODAY)
    const todo = siteStatus(progress).todo
    expect(todo[0].item.id).toBe('utility')
    expect(todo.slice(1).map(row => row.item.id).sort()).toEqual(['development', 'planning'])
    expect(todo.slice(1).every(row => row.stuck)).toBe(true)
    expect(todoReason(todo.find(row => row.item.id === 'planning')!, 'en')).toBe('A reply email has arrived. Read it and record the reply')
    expect(todoReason(todo.find(row => row.item.id === 'development')!, 'en')).toBe('The email may not have been delivered. Check the address')
    expect(progress.find(row => row.item.id === 'fiber')?.stuck).toBe(false)
  })
  it('lets one refusal decide the topic even when the other office allows it', () => {
    const record = answered({ outcome: 'ok', prefecture: { outcome: 'ng', date: '2026-12-11', who: '県 開発指導課', note: '区域外' } })
    expect(overallOutcome('development', record)).toBe('ng')
    expect(overallOutcome('development', answered({ outcome: 'conditional', prefecture: { outcome: 'ok', date: '', who: '', note: '' } }))).toBe('conditional')
    // The utility has no prefectural counterpart, so a stray prefecture entry is ignored.
    expect(overallOutcome('utility', record)).toBe('ok')
  })
  it('does not count a result until the reply is recorded, or after the boundary changed', () => {
    expect(overallOutcome('planning', { ...emptyRecord(), status: 'asked', outcome: 'ng' })).toBeUndefined()
    expect(overallOutcome('planning', answered({ outcome: 'ng', beforeBoundary: true }))).toBeUndefined()
  })
  it('treats a passed date as overdue only while something is still to be done', () => {
    expect(isOverdue({ ...emptyRecord(), status: 'asked', dueDate: '2026-12-11' }, TODAY)).toBe(true)
    expect(isOverdue({ ...emptyRecord(), status: 'asked', dueDate: TODAY }, TODAY)).toBe(false)
    expect(isOverdue(answered({ dueDate: '2026-12-01' }), TODAY)).toBe(false)
    expect(isOverdue(answered({ dueDate: '2026-12-01', nextAction: '事前協議の申込み' }), TODAY)).toBe(true)
  })
  it('logs status, result and call changes, and leaves an action the caller logged alone', () => {
    const at = '2026-12-12T01:00:00.000Z'
    const asked = withHistory(undefined, { ...emptyRecord(), status: 'asked' }, at)
    expect(asked.history).toEqual([{ at, kind: 'status', text: 'asked' }])
    const replied = withHistory(asked, { ...asked, ...answered({ outcome: 'ng' }), prefecture: { outcome: 'ok', date: '', who: '', note: '' } }, at)
    expect(replied.history?.map(event => event.text)).toEqual(['asked', 'answered', 'office:ng', 'prefecture:ok'])
    expect(withHistory(replied, { ...replied, who: '都市計画課' }, at)).toEqual({ ...replied, who: '都市計画課' })
    const mailed = addEvent({ ...emptyRecord(), status: 'asked' }, 'email', 'office@example.invalid', at)
    expect(withHistory(undefined, mailed, at).history).toHaveLength(1)
    expect(eventLabel(mailed.history![0], 'ja')).toBe('メールを送信 · office@example.invalid')
    expect(eventLabel(replied.history![3], 'ja')).toBe('県の結果：可')
  })
  it('counts a topic where the prefecture and the municipality disagree, and says so in one line', () => {
    const split = answered({ outcome: 'ok', reason: '市は区域外と判断', evidence: 'https://mail.example/1', prefecture: { outcome: 'ng', date: '2026-12-11', who: '県 開発指導課', note: '区域内' } })
    expect(isSplit('development', split)).toBe(true)
    expect(isSplit('development', answered({ outcome: 'ok', prefecture: { outcome: 'ok', date: '', who: '', note: '' } }))).toBe(false)
    // Only one side has answered: nothing to compare yet.
    expect(isSplit('development', { ...emptyRecord(), prefecture: { outcome: 'ng', date: '', who: '', note: '' } })).toBe(false)
    const [row] = siteProgress([candidate('split', { development: split, planning: answered({ outcome: 'ok' }) })], TODAY)
    expect(row.counts).toMatchObject({ answered: 2, split: 1 })
    expect(checkLine(row.counts, 'ja')).toBe(`窓口確認 2/${row.counts.total} 完了・県と市町村で食い違い 1件・不可 1件`)
    expect(checkLine({ ...row.counts, split: 0, ng: 0 }, 'en')).toBe(`Office checks 2/${row.counts.total} done`)
    expect(row.stuck.map(entry => entry.item.id)).toContain('development')
    const csv = progressCsv([row], 'ja')
    for (const value of ['県の回答日', '県の確認先', '理由・根拠', '証跡', '県 開発指導課', '市は区域外と判断', 'https://mail.example/1', '県と市町村で結果が違う']) expect(csv).toContain(value)
    expect(evidenceText({ ...split, mailThreadId: 't1', agentCalls: [] }, 'ja')).toBe('https://mail.example/1 / Gmailスレッド t1')
  })
  it('puts the site with a refusal first and lists what is stuck', () => {
    const clear = candidate('clear', { planning: answered({ outcome: 'ok' }) })
    const refused = candidate('refused', {
      development: answered({ outcome: 'ok', prefecture: { outcome: 'ng', date: '2026-12-11', who: '', note: '' } }),
      utility: { ...emptyRecord(), status: 'asked', date: '2026-12-01', dueDate: '2026-12-08', nextAction: '回答を催促' },
    })
    const rows = siteProgress([clear, refused], TODAY)
    expect(rows.map(row => row.candidate.site.id)).toEqual(['refused', 'clear'])
    expect(rows[0].counts).toMatchObject({ ng: 1, overdue: 1, asked: 1, answered: 1 })
    expect(rows[0].stuck.map(entry => entry.item.id).sort()).toEqual(['development', 'utility'])
    expect(rows[1].counts).toMatchObject({ ok: 1, ng: 0, overdue: 0 })
    expect(rows[1].counts.total).toBe(rows[1].counts.answered + rows[1].counts.asked + rows[1].counts.blocked + rows[1].counts.notAsked)
    const csv = progressCsv(rows, 'ja')
    expect(csv).toContain('回答を催促')
    expect(csv).toContain('期日超過（2026-12-08）')
  })
  it('counts every generated check once', () => {
    const entry = candidate('one', {})
    const items = itemProgress(generateInquiries(entry.site, entry.evaluation, entry.assumptions), entry.inquiries, TODAY)
    expect(countProgress(items)).toMatchObject({ total: items.length, notAsked: items.length, answered: 0 })
  })
  it('puts an office in one place: a reply to read is the user\'s move, a follow-up out is a wait', () => {
    const base = candidate('replies', {})
    const fiber = generateInquiries(base.site, base.evaluation, base.assumptions).find(i => i.id === 'fiber')!
    const status = (record: InquiryRecord) => siteStatus(itemProgress([fiber], { fiber: record }, TODAY))
    const asked = { ...emptyRecord(), status: 'asked' as const, date: '2026-12-02', mailThreadId: 't' }
    const replied = status({ ...asked, mailReply: { at: '2026-12-10T00:00:00Z', from: 'office@example.invalid', snippet: '' } })
    expect([replied.todo.length, replied.waiting.length]).toEqual([1, 0])
    expect(todoReason(replied.todo[0], 'ja')).toContain('返信メールが届いています')
    // One of the questions answered: the rest is work to do until a follow-up goes out, then a wait again.
    const partly = { ...asked, status: 'answered' as const, replies: [{ q: fiber.questions[0].ja, a: '可能' }] }
    const open = status(partly)
    expect([open.todo.length, open.waiting.length]).toEqual([1, 0])
    expect(todoReason(open.todo[0], 'ja')).toBe(`未回答の質問が${fiber.questions.length - 1}件。残りを再照会する`)
    const followed = status({ ...partly, reAskedAt: '2026-12-11T00:00:00Z' })
    expect([followed.todo.length, followed.waiting.length]).toEqual([0, 1])
    const again = status({ ...partly, reAskedAt: '2026-12-11T00:00:00Z', mailReply: { at: '2026-12-12T00:00:00Z', from: 'office@example.invalid', snippet: '' } })
    expect([again.todo.length, again.waiting.length]).toEqual([1, 0])
  })
  it('splits one site into what the user does, what waits on an office, and recent activity', () => {
    const entry = candidate('status', {
      development: answered({ outcome: 'ng', history: [{ at: '2026-12-11T02:00:00.000Z', kind: 'reply', text: 'office:ng' }] }),
      planning: answered({ outcome: 'ok', nextAction: '事前協議を予約', dueDate: '2026-12-20' }),
      utility: { ...emptyRecord(), status: 'asked', date: '2026-12-02', dueDate: '2026-12-08', history: [{ at: '2026-12-02T03:00:00.000Z', kind: 'email', text: 'office@example.invalid' }] },
      fiber: { ...emptyRecord(), status: 'asked', date: '2026-12-10' },
    })
    const status = siteStatus(itemProgress(generateInquiries(entry.site, entry.evaluation, entry.assumptions), entry.inquiries, TODAY))
    // Overdue first, then the refusal, then the planned step by due date.
    expect(status.todo.map(item => item.item.id)).toEqual(['utility', 'development', 'planning'])
    expect(status.todo.map(item => todoReason(item, 'ja'))).toEqual(['期日を過ぎています', '不可の回答。進め方を決める', '事前協議を予約'])
    // The longest wait comes first.
    expect(status.waiting.map(item => item.item.id)).toEqual(['utility', 'fiber'])
    expect(status.notAsked.every(item => item.record.status === 'not-asked')).toBe(true)
    expect(status.todo.length + status.notAsked.length + 1).toBe(status.counts.total)
    expect(status.recent.map(row => row.item.id)).toEqual(['development', 'utility'])
    expect(status.emails).toBe(1)
    expect(waitingDays('2026-12-02', TODAY)).toBe(10)
    expect(waitingDays('', TODAY)).toBeNull()
    expect(waitingDays('2026-12-20', TODAY)).toBeNull()
  })
})
