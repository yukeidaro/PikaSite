import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../config'
import { rectangle } from '../engine/geometry'
import { emptyRecord, type Inquiry } from '../engine/inquiries'
import { text, type Evaluation, type InquiryRecord } from '../types'
import { campus, coolingFor } from './campusModel'
import { officeRows } from './officeLens'

const item = (id: Inquiry['id']): Inquiry => ({
  id, office: text(id,id), topic: text(id,id), why: text('',''), law: text('',''),
  questions: [text('a','a'),text('b','b')], documents: [], rules: [],
})
const today = '2026-12-15'
const asked = { ...emptyRecord(), status: 'asked' as const }
const sent = { ...asked, mailMessageId: 'm', sentRecipient: 'test@example.invalid' }
const reply = { at: '2026-12-14T10:00:00Z', from: 'office', snippet: 'test' }
const step = (patch: Partial<InquiryRecord>) => officeRows([item('utility')], { utility: {...emptyRecord(), ...patch} }, today, 'en')[0]

describe('office checks on the map', () => {
  it('never infers email delivery from a draft, an offline contact or a demo call', () => {
    expect(step({}).flow).toBe('none')
    expect(step({ ...asked, sentRecipient: 'someone' }).flow).toBe('none')
    expect(step({ agentCalls: [{id: 'demo', date: today, summary: '', nextSteps: [], transcript: [], answers: [], error: null}] }).label).toBe('Not asked')
    expect(step(sent)).toMatchObject({ flow: 'sent', role: 'substation' })
    expect(step({ ...sent, mailBounced: true, mailReply: reply }).flow).toBe('none')
  })
  it('shows incoming mail separately from a confirmed reply and supports follow-ups', () => {
    const received = { ...sent, mailReply: reply }
    expect(step(received)).toMatchObject({ flow: 'received', label: 'Reply received' })
    const partial = { ...received, status: 'answered' as const, replies: [{q:'a',a:'yes'}] }
    expect(step(partial)).toMatchObject({ flow: 'none', label: 'Partial reply' })
    expect(step({ ...partial, mailReply: undefined, reAskedAt: reply.at }).flow).toBe('sent')
    expect(step({ ...partial, beforeBoundary: true }).label).toBe('Old boundary')
    expect(step({ ...sent, dueDate: '2026-12-10' }).label).toBe('Overdue')
  })
  it('prioritizes negative decisions and incoming mail over pending and untouched items', () => {
    const rows = officeRows([item('utility'),item('planning'),item('water'),item('building')], {
      planning: { ...sent, mailReply: reply }, water: sent, building: { ...emptyRecord(), status: 'answered', answer:'no', outcome:'ng' },
    },today,'ja')
    expect(rows.map(r => r.item.id)).toEqual(['building','planning','water','utility'])
    expect(rows[0].label).toBe('不可')
  })
})

describe('3D concept geometry', () => {
  for (const facilityType of ['campus','small','container'] as const) it(`keeps the ${facilityType} plan and capacity intact`, () => {
    const a = { ...DEFAULTS, facilityType }
    const result = { fit: { itMw: 1, features: { type: 'FeatureCollection', features: [
      { ...rectangle([141.3,43.2],12.2,2.5), properties: { role:'hall', id:'hall-1', discipline:'building', height:3, color:'#abc', ...(facilityType === 'container' && {moduleId:a.moduleId}) } },
      { ...rectangle([141.301,43.2],18,24), properties: { role:'cooling', id:'cooling-1', discipline:'cooling', height:5, color:'#def' } },
    ] } } } as Evaluation
    const before = structuredClone(result.fit)
    const features = campus(result,a).features
    const parts = features.map(f => f.properties.part)
    expect(parts).toContain(facilityType === 'container' ? 'rib' : facilityType === 'small' ? 'glazing' : 'roof-bank')
    expect(parts.includes('tower')).toBe(coolingFor(a) === 'water')
    expect(parts).toContain('fan')
    expect(features.every(f => (f.properties.base ?? 0) < f.properties.height)).toBe(true)
    expect(features.every(f => f.geometry.coordinates[0][0].every((v, i) => v === f.geometry.coordinates[0].at(-1)![i]))).toBe(true)
    expect(result.fit).toEqual(before)
    expect(campus(result,a,false).features.every(f => !f.properties.part)).toBe(true)
  })
})
