import {expect,it,vi} from 'vitest'
import {allowed,mergeEntry,cleanSurvey} from './cloudStore'
import {firstUsage,recordUsage} from './client'
import {planLabel} from './model'
const row=(value:string|null,day:number,dirty=false)=>({key:'site:test',payload:{value},updated_at:new Date(day*86400000).toISOString(),dirty})
it('keeps local-only work and applies the latest acknowledged value or tombstone',()=>{
  expect(mergeEntry(row('draft',1,true),undefined)).toEqual(row('draft',1,true))
  expect(mergeEntry(row('old',1),row(null,2))).toEqual(row(null,2))
  expect(mergeEntry(row(null,2),row('old',1))).toEqual(row(null,2))
})
it('rebases a pending edit or deletion and acknowledges an identical upload',()=>{
  for (const value of [null,'edit']) {
    const merged=mergeEntry(row(value,1,true),row('remote',2))
    expect(merged?.payload.value).toBe(value)
    expect(merged!.updated_at > row('remote',2).updated_at).toBe(true)
    expect(mergeEntry(merged,row(value,3))).toEqual(row(value,3))
  }
})
it('keeps office email text and sent marks in the account, and the sender details in the browser',()=>{
  for (const key of ['site:a','pika:draft:a','pika:working:a','pika:survey:a','pika:mail:a','pika:mail-sent:a','pika:survey-author']) expect(allowed(key)).toBe(true)
  for (const key of ['pika:mail:sender','sitecheck:language:v1','other']) expect(allowed(key)).toBe(false)
})
it('removes the legacy registered owner cell',()=>{
  expect(JSON.parse(cleanSurvey('{"cells":{"property.4":"private","property.1":"field"}}'))).toEqual({cells:{'property.1':'field'}})
})
it('counts an action once and a second intentional action separately',()=>{
  const action={}
  expect(firstUsage(action)).toBe(true)
  expect(firstUsage(action)).toBe(false)
  expect(firstUsage({})).toBe(true)
})
it('maps trial plans and retains other assigned plan labels',()=>{
  expect(planLabel('unlimited','ja')).toBe('無制限プラン（試用）')
  expect(planLabel('Pilot','en')).toBe('Pilot')
})

it('writes one usage row for a completed evaluation and none after sign-out',async()=>{
  const insert=vi.fn(async(_row:object)=>({data:null,error:null}))
  const session=vi.fn().mockResolvedValue({data:{session:{user:{id:'test-user'}}},error:null})
  vi.stubEnv('VITE_SUPABASE_URL','https://example.invalid')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY','test')
  vi.doMock('@supabase/supabase-js',()=>({createClient:()=>({
    auth:{getSession:session},from:()=>({insert})
  })}))
  try {
    const action={}
    await Promise.all([recordUsage('evaluate','example',action),recordUsage('evaluate','example',action)])
    session.mockResolvedValue({data:{session:null},error:null})
    await recordUsage('export')
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert.mock.calls[0]).toEqual([expect.objectContaining({kind:'evaluate',site_ref:expect.stringMatching(/^[0-9a-f]{24}$/)})])
  } finally {vi.unstubAllEnvs();vi.doUnmock('@supabase/supabase-js')}
})
