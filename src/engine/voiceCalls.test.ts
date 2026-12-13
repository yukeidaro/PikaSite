import { describe, expect, it, vi } from 'vitest'
import { emptyRecord } from './inquiries'
import { hasRecordedUtilityValues, isCallRecord, hasRecordedAnswer } from './inquiryAnswers'
import { voiceAvailable, voiceCandidates, startVoiceCall, readVoiceCall, recordVoiceResult, type VoiceQuestion, type VoiceResult } from './voiceCalls'

const questions: VoiceQuestion[] = [
  { id: 'routing', text: 'Which office handles intake?', prediction: 'City intake' },
  { id: 'documents', text: 'Which documents are needed?', prediction: null },
  { id: 'timing', text: 'When should the documents arrive?', prediction: null },
]
const ended: VoiceResult = {
  status: 'ended',
  transcript: [{ speaker: 'office', text: 'Mock demo reply.', t: 1 }],
  answers: [
    { question_id: 'documents', answer: 'A site outline.', matches_prediction: 'matches', note: '' },
    { question_id: 'routing', answer: ' General intake. ', matches_prediction: 'differs', note: 'Demo' },
    { question_id: 'timing', answer: '  ', matches_prediction: 'new_info', note: '' },
    { question_id: 'not-asked', answer: 'Unrelated answer.', matches_prediction: 'matches', note: '' },
  ],
  summary: 'Mock summary.',
  next_steps: ['Confirm timing.'],
  error: null,
}

describe('voice call result mapping', () => {
  it('keeps a demo call as a call record only: the inquiry is not answered and the recorded reply is untouched', () => {
    const record = recordVoiceResult(emptyRecord(), 'demo-call', questions, ended, '2026-12-05T16:00:00Z')
    expect(record).toMatchObject({
      status: 'not-asked', date: '', answer: '',
      agentCalls: [{
        id: 'demo-call', date: '2026-12-06', summary: ended.summary, transcript: ended.transcript, nextSteps: ended.next_steps,
        answers: [
          { questionId: 'routing', answer: 'General intake.', comparison: 'differs' },
          { questionId: 'documents', answer: 'A site outline.', comparison: 'new_info' },
        ],
      }],
    })
    expect(record.agentCalls?.[0].answers).toHaveLength(2)
    expect(record.agentCalls?.[0].questions).toEqual(questions)
    expect(isCallRecord(record.agentCalls?.[0])).toBe(true)
    expect(recordVoiceResult(record, 'demo-call', questions, ended, '2026-12-05T16:00:00Z')).toBe(record)
    // Even on an inquiry marked answered, what a demo participant said is not the office's reply.
    expect(hasRecordedAnswer({ ...record, status: 'answered' })).toBe(false)
    expect(hasRecordedAnswer({ ...record, status: 'answered', answer: 'Reply from the office.' })).toBe(true)
  })

  it('keeps the original before-call context after reload and accepts older records without it', () => {
    const request = questions.map(question => ({ ...question }))
    const record = recordVoiceResult(emptyRecord(), 'demo-call', request, ended, '2026-12-05T16:00:00Z')
    request[0].prediction = 'Changed after the call'
    const restored = JSON.parse(JSON.stringify(record.agentCalls![0]))
    expect(restored.questions[0].prediction).toBe('City intake')
    expect(isCallRecord(restored)).toBe(true)
    const legacy = { ...restored }
    delete legacy.questions
    expect(isCallRecord(legacy)).toBe(true)
    expect(isCallRecord({ ...restored, questions: [{ id: 'routing', text: 'Routing', prediction: 42 }] })).toBe(false)
  })

  it('does not mark an active or unanswered call answered, even when a summary exists', () => {
    const blank = emptyRecord()
    expect(recordVoiceResult(blank, 'demo-call', questions, { ...ended, status: 'in_progress' }, '2026-12-05T16:00:00Z')).toBe(blank)
    const record = recordVoiceResult(blank, 'demo-call', questions, { ...ended, answers: [], error: 'Demo disconnected' }, '2026-12-05T16:00:00Z')
    expect(record).toMatchObject({ status: 'not-asked', answer: '', agentCalls: [{ answers: [], error: 'Demo disconnected' }] })
  })

  it('does not promote previously drafted utility values to an office reply when a demo call ends', () => {
    const draft = { ...emptyRecord(), capacityKva: '500' }
    const record = recordVoiceResult(draft, 'demo-call', questions, ended, '2026-12-05T16:00:00Z')
    expect(record.status).toBe('not-asked')
    expect(hasRecordedUtilityValues(record)).toBe(false)
    const asked = recordVoiceResult({ ...draft, status: 'asked', date: '2026-12-01' }, 'demo-call', questions, ended, '2026-12-05T16:00:00Z')
    expect(asked).toMatchObject({ status: 'asked', date: '2026-12-01', answer: '' })
  })
})

describe('voice API routing', () => {
  it('probes localhost first only on a local page and respects the build override', () => {
    const local = 'http://localhost:8787'
    const cloud = 'https://pikasite-voice.fly.dev'
    expect(voiceCandidates('localhost')).toEqual([local, cloud])
    expect(voiceCandidates('127.0.0.1', local)).toEqual([local])
    expect(voiceCandidates('cloneisjun.github.io')).toEqual([cloud])
    expect(voiceCandidates('localhost', 'https://voice.example/')).toEqual([local, 'https://voice.example'])
  })

  it('falls through an unhealthy local service and uses the cloud access requirement', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(Response.json({ ok: true, accessCodeRequired: true }))
    vi.stubGlobal('location', { hostname: 'localhost' })
    vi.stubGlobal('fetch', fetcher)
    vi.stubEnv('VITE_VOICE_API_URL', 'https://voice.example')
    try {
      expect(await voiceAvailable(new AbortController().signal)).toEqual({ baseUrl: 'https://voice.example', accessCodeRequired: true })
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['http://localhost:8787/health', 'https://voice.example/health'])
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    }
  })

  it('sends the code on protected mutations and pins polling and hangup to the selected API', async () => {
    const service = { baseUrl: 'https://voice.example', accessCodeRequired: true }
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ callId: 'one', officeJoinUrl: 'https://voice.example/office' }))
      .mockResolvedValueOnce(Response.json(ended)).mockResolvedValueOnce(Response.json(ended))
    vi.stubGlobal('fetch', fetcher)
    vi.stubGlobal('sessionStorage', { getItem: () => 'fixture' })
    try {
      const session = await startVoiceCall(service, { office: 'Demo', division: '', topic: 'Demo', language: 'en', site: {}, questions, documents: [] }, 'fixture')
      const signal = new AbortController().signal
      await readVoiceCall(session, signal)
      await readVoiceCall(session, signal, true)
      expect(fetcher.mock.calls.map(([url, init]) => [url, init.headers.get('X-Pika-Access-Code')])).toEqual([
        [service.baseUrl + '/calls', 'fixture'], [service.baseUrl + '/calls/one', null], [service.baseUrl + '/calls/one/end', 'fixture'],
      ])
    } finally { vi.unstubAllGlobals() }
  })
})
