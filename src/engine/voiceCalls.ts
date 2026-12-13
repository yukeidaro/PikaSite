import type { AnswerComparison, CallTranscriptEntry, InquiryQuestion, InquiryRecord, Lang } from '../types'
import { jstDate } from '../format'
import { isComparison, isStringList, isTranscript } from './inquiryAnswers'
import { isRecord } from '../validation'

const LOCAL_URL = 'http://localhost:8787'
const CLOUD_URL = 'https://pikasite-voice.fly.dev'
export type VoiceService = { baseUrl: string; accessCodeRequired: boolean }
export class IncorrectAccessCode extends Error {}

export function voiceCandidates(hostname: string, configured?: string) {
  const cloud = configured?.trim().replace(/\/+$/, '') || CLOUD_URL
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) && cloud !== LOCAL_URL ? [LOCAL_URL, cloud] : [cloud]
}

export function codeStorageKey(service: VoiceService) {
  return `pikasite.voice.accessCode:${service.baseUrl}`
}
export type VoiceQuestion = InquiryQuestion
export type VoiceRequest = { office: string; division: string; topic: string; language: Lang; site: Record<string, string | number>; questions: VoiceQuestion[]; documents: string[] }
type VoiceAnswer = { question_id: string; answer: string; matches_prediction: AnswerComparison; note: string }
export type VoiceResult = {
  status: 'ringing' | 'in_progress' | 'ended'
  transcript: CallTranscriptEntry[]
  answers: VoiceAnswer[]
  summary: string
  next_steps: string[]
  error: string | null
}
export type VoiceSession = { service: VoiceService; callId: string; officeJoinUrl: string }

export async function voiceAvailable(signal: AbortSignal) {
  for (const baseUrl of voiceCandidates(location.hostname, import.meta.env.VITE_VOICE_API_URL)) {
    if (signal.aborted) break
    try {
      const response = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(baseUrl === LOCAL_URL ? 1200 : 5000)]),
        cache: 'no-store',
      })
      if (!response.ok) continue
      const body: unknown = await response.json()
      if (isRecord(body) && body.ok === true) return { baseUrl, accessCodeRequired: body.accessCodeRequired === true }
    } catch { /* Try the next configured service. */ }
  }
  return null
}

async function request(service: VoiceService, path: string, init: RequestInit, code?: string): Promise<unknown> {
  const headers = new Headers(init.headers)
  if (service.accessCodeRequired && init.method === 'POST') {
    headers.set('X-Pika-Access-Code', code ?? sessionStorage.getItem(codeStorageKey(service)) ?? '')
  }
  const response = await fetch(`${service.baseUrl}${path}`, { ...init, headers, redirect: 'error', cache: 'no-store' })
  if (response.status === 401) throw new IncorrectAccessCode('access code incorrect')
  if (!response.ok) throw new Error(`Voice service HTTP ${response.status}`)
  return response.json()
}

export async function startVoiceCall(service: VoiceService, body: VoiceRequest, code?: string): Promise<VoiceSession> {
  const result = await request(service, '/calls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) }, code)
  if (!isRecord(result) || typeof result.callId !== 'string' || !result.callId || typeof result.officeJoinUrl !== 'string') throw new Error('Invalid voice invitation')
  const link = new URL(result.officeJoinUrl)
  if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) throw new Error('Invalid office join URL')
  return { service, callId: result.callId, officeJoinUrl: link.href }
}

function isVoiceAnswer(value: unknown): value is VoiceAnswer {
  return isRecord(value) && typeof value.question_id === 'string' && typeof value.answer === 'string' && isComparison(value.matches_prediction) && typeof value.note === 'string'
}

export async function readVoiceCall(session: VoiceSession, signal: AbortSignal, end = false): Promise<VoiceResult> {
  const result = await request(session.service, `/calls/${encodeURIComponent(session.callId)}${end ? '/end' : ''}`, {
    method: end ? 'POST' : 'GET',
    signal: AbortSignal.any([signal, AbortSignal.timeout(end ? 35000 : 3000)]),
  })
  if (!isRecord(result) || (result.status !== 'ringing' && result.status !== 'in_progress' && result.status !== 'ended')
    || !isTranscript(result.transcript) || !Array.isArray(result.answers) || !result.answers.every(isVoiceAnswer)
    || typeof result.summary !== 'string' || !isStringList(result.next_steps)
    || (result.error != null && typeof result.error !== 'string')) throw new Error('Invalid voice call result')
  return { status: result.status, transcript: result.transcript, answers: result.answers, summary: result.summary, next_steps: result.next_steps, error: result.error ?? null }
}

export function recordVoiceResult(record: InquiryRecord, id: string, questions: VoiceQuestion[], result: VoiceResult, endedAt: string): InquiryRecord {
  if (result.status !== 'ended' || record.agentCalls?.some(call => call.id === id)) return record
  const byId = new Map(result.answers.filter(answer => answer.answer.trim()).map(answer => [answer.question_id, answer]))
  const answers = questions.flatMap(question => {
    const reply = byId.get(question.id)
    if (!reply) return []
    const comparison = question.prediction?.trim() ? reply.matches_prediction : 'new_info'
    return [{ questionId: question.id, question: question.text, answer: reply.answer.trim(), comparison, note: reply.note }]
  })
  // The office side of these calls is a demo participant, so the call is kept as a record only:
  // it never marks the inquiry as answered and its answers never join the recorded reply.
  return { ...record, agentCalls: [...(record.agentCalls ?? []), { id, date: jstDate(endedAt), completedAt: endedAt, summary: result.summary, nextSteps: result.next_steps, transcript: result.transcript, answers, error: result.error, questions: questions.map(question => ({ ...question })) }] }
}
