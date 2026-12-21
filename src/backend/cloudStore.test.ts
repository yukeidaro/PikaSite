import {expect,it,vi} from 'vitest'
import {allowed,mergeEntry,cleanSurvey,profileKeys,profilePrefix,projectRead,projectWrite,savedProjects,startCloud} from './cloudStore'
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
it('preserves the server value even when demo profile creation was newer',()=>{
  const remote=row('edited profile',1)
  expect(mergeEntry({...row('demo profile',2,true),createOnly:true},remote)).toBe(remote)
  expect(mergeEntry({...row('demo profile',2,true),createOnly:true},row(null,1))?.payload.value).toBeNull()
})
it('keeps the same project keys isolated across workspaces, members, personal and signed-out caches', async()=>{
  const values = new Map<string,string>()
  vi.stubGlobal('localStorage',{
    get length(){return values.size}, key:(i:number)=>[...values.keys()][i] ?? null,
    setItem:(key:string,value:string)=>values.set(key,value), getItem:(key:string)=>values.get(key) ?? null,
    removeItem:(key:string)=>values.delete(key),
  })
  vi.stubGlobal('sessionStorage',new EventTarget())
  vi.stubGlobal('window',new EventTarget())
  vi.stubEnv('VITE_SUPABASE_URL','')
  const key='site:sample'
  const profile=profilePrefix+'profile'
  let stop:ReturnType<typeof startCloud>|undefined
  const useSpace=(id:string,ws?:string)=>{
    stop?.()
    stop=startCloud(id,()=>{},()=>{},ws)
    return stop
  }
  try {
    projectWrite(profile,'local profile',localStorage)
    const alpha=useSpace('account','alpha')
    expect(projectRead(profile,localStorage)).toBeNull()
    projectWrite(key,'"alpha candidate"',localStorage)
    projectWrite(profile,'alpha profile',localStorage)
    expect(await alpha.flush()).toBe(false)
    useSpace('account','beta')
    expect(savedProjects()).toEqual([])
    expect(profileKeys()).toEqual([])
    projectWrite(key,'"beta candidate"',localStorage)
    useSpace('other-account','alpha')
    expect(savedProjects()).toEqual([])
    useSpace('account')
    expect(projectRead(profile,localStorage)).toBe('local profile')
    expect(savedProjects()).toEqual([])
    projectWrite(key,'"personal candidate"',localStorage)
    useSpace('account','alpha')
    expect(savedProjects()).toEqual(['alpha candidate'])
    expect(profileKeys()).toEqual([profile])
    expect(projectRead(profile,localStorage)).toBe('alpha profile')
    useSpace('account','beta')
    expect(savedProjects()).toEqual(['beta candidate'])
    expect(projectRead(profile,localStorage)).toBeNull()
  } finally { stop?.(); vi.unstubAllGlobals(); vi.unstubAllEnvs() }
  expect(values.has(`pika:account:account:${key}`)).toBe(true)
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
