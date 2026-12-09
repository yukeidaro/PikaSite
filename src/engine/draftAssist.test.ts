import { expect, it, vi } from 'vitest'
import { requestRevision, type DraftRequest } from './draftAssist'
import { consultationMail } from './inquiryEmail'

const request: DraftRequest = { lang:'en', draft:'abc', selectionStart:1, selectionEnd:2, selectedText:'b', instruction:'shorten',
  facts:{requested:{itMw:0,kw:0,kva:0,voltage:'—',stated:false},nearest:null,name:'',location:'',addressVerified:false,areaM2:0,evaluatedAt:'',pue:1,powerFactor:1,supplyDate:'',phasing:''} }
it('posts the draft, exact selection and facts and returns a validated preview', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({replacement:'B',note:'updated'}))
  await expect(requestRevision('/assist',request,new AbortController().signal,send)).resolves.toEqual({replacement:'B',note:'updated'})
  expect(send).toHaveBeenCalledWith('/assist',expect.objectContaining({method:'POST',body:JSON.stringify(request),signal:expect.any(AbortSignal)}))
})
it.each([new Response(null,{status:503}), new Response('invalid'), Response.json({note:'missing'}), Response.json({replacement:42}), Response.json({replacement:'a'.repeat(4001)})])('rejects invalid responses', async response => {
  await expect(requestRevision('/assist',request,new AbortController().signal,vi.fn().mockResolvedValue(response))).rejects.toThrow()
})
it('keeps subject and recipient when encoded Japanese exceeds the mail limit', () => {
  const short = consultationMail('','A&B','one\ntwo')
  expect(short).toEqual({copyBody:false,href:'mailto:?subject=A%26B&body=one%0D%0Atwo'})
  expect(consultationMail('a+b@example.test','A&B','文'.repeat(200))).toEqual({copyBody:true,href:'mailto:a%2Bb@example.test?subject=A%26B'})
})
it('propagates cancellation to the fetch in flight', async () => {
  const controller = new AbortController()
  const send: typeof fetch = (_url, init) => new Promise((_resolve,reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {once:true})
  })
  const pending = requestRevision('/assist',request,controller.signal,send)
  controller.abort()
  await expect(pending).rejects.toMatchObject({name:'AbortError'})
})
