import { withClient } from './client'

type Entry = { key:string; payload:{value:string|null}; updated_at:string; dirty?:boolean }
export type SaveState = 'saving'|'offline'|'saved'
export function mergeEntry(local:Entry|undefined, remote:Entry|undefined):Entry|undefined {
  if (!remote) return local
  if (!local) return remote
  if (local.payload.value === remote.payload.value && Date.parse(local.updated_at) <= Date.parse(remote.updated_at)) return remote
  if (local.dirty && Date.parse(local.updated_at) <= Date.parse(remote.updated_at))
    return {...local,updated_at:new Date(Date.parse(remote.updated_at)+1).toISOString()}
  return Date.parse(local.updated_at) > Date.parse(remote.updated_at) ? local : remote
}
let user = ''
let changed: (()=>void)|undefined
const prefix = () => 'pika:account:'+user+':'
const keys = (s:Storage) => Array.from({length:s.length},(_,i)=>s.key(i)!).filter(Boolean)
function entries() {
  return keys(localStorage).filter(k=>k.startsWith(prefix())).map(k=>JSON.parse(localStorage.getItem(k)!) as Entry)
}
function entry(key:string):Entry|undefined {
  return JSON.parse(localStorage.getItem(prefix()+key) || 'null') ?? undefined
}
export const cloudAccount = () => user
export function projectRead(key:string, storage:Storage) {
  return user ? entry(key)?.payload.value ?? null : storage.getItem(key)
}
export function projectWrite(key:string,value:string|null,storage:Storage) {
  if (!user) {
    if (value === null) storage.removeItem(key)
    else storage.setItem(key,value)
    return
  }
  const previous = entry(key)
  if ((previous?.payload.value ?? null) === value) return
  const updated_at = new Date(Math.max(Date.now(),Date.parse(previous?.updated_at || '')+1 || 0)).toISOString()
  localStorage.setItem(prefix()+key,JSON.stringify({key,payload:{value},updated_at,dirty:true}))
  changed?.()
}
export function savedProjects() {
  return entries().filter(e=>e.key.startsWith('site:') && e.payload.value).map(e=>JSON.parse(e.payload.value!))
}
export function clearProjects() {
  if (user) for (const e of entries()) projectWrite(e.key,null,localStorage)
}
const shortlist = 'sitecheck:shortlist:v1'
export const profilePrefix = 'pika:requirement-profile:'
export function profileKeys() {
  const account = user ? prefix() : ''
  return keys(localStorage).filter(key => key.startsWith(account + profilePrefix)).map(key => key.slice(account.length))
}
/**
 * The keys kept in the account. Every key saved with projectWrite must be listed: one that was missing
 * was uploaded once, never read back, and then refused as a duplicate on each later save.
 * The email sender's own name and phone stay in this browser.
 */
export function allowed(key:string) {
  return key !== 'pika:mail:sender' && (['site:', 'pika:draft:', 'pika:working:', 'pika:survey:', 'pika:mail:', 'pika:mail-sent:', profilePrefix].some(p=>key.startsWith(p)) || ['pika:survey-author','pika:agent-conversation','pikasite:conversation:v1'].includes(key))
}
export function cleanSurvey(raw:string) {
  const form = JSON.parse(raw)
  if (form?.cells) delete form.cells['property.4']
  return JSON.stringify(form)
}
function importDemo() {
  const raw = localStorage.getItem(shortlist)
  if (raw) {
    const list = JSON.parse(raw)
    if (list.version === 1 && Array.isArray(list.sites)) {
      const remaining = list.sites.filter((s:{site?:{id?:string}})=>{
        if (!s?.site?.id) return true
        const key='site:'+s.site.id
        const value=JSON.stringify(s)
        if (entry(key)?.dirty && entry(key)?.payload.value !== value) return true
        projectWrite(key,value,localStorage)
        return false
      })
      if (!remaining.length) localStorage.removeItem(shortlist)
      else localStorage.setItem(shortlist,JSON.stringify({...list,sites:remaining}))
    }
  }
  for (const storage of [localStorage,sessionStorage]) for (const key of keys(storage)) {
    if (!allowed(key) || key.startsWith('site:')) continue
    const raw = storage.getItem(key)!
    const value=key.startsWith('pika:survey:') ? cleanSurvey(raw) : raw
    if (entry(key)?.dirty && entry(key)?.payload.value !== value) continue
    projectWrite(key,value,storage)
    storage.removeItem(key)
  }
}
export function startCloud(id:string,status:(state:SaveState)=>void, refresh:(key:string)=>void) {
  user=id
  let active=true, running=false, delay=2000
  let timer:ReturnType<typeof setTimeout>
  function schedule() {
    status('saving')
    clearTimeout(timer)
    timer=setTimeout(sync,2000)
  }
  changed=schedule
  async function sync() {
    if (!active || running) return
    running=true
    const result=await withClient(async client=>{
      const {data:{session},error:authError}=await client.auth.getSession()
      if (!active) return
      if (authError || session?.user.id!==id) throw Error('session changed')
      if (!imported) {importDemo(); imported=true}
      const remote=new Map<string,Entry>()
      for (let offset=0;active;offset+=500) {
        const {data,error}=await client.from('pikasite_projects').select('key,payload,updated_at').eq('user_id',id).order('key').range(offset,offset+499)
        if (error) throw error
        for (const row of data as Entry[]) if (allowed(row.key)) remote.set(row.key,row)
        if (data.length<500) break
      }
      if (!active) return

      let retry=false
      for (const key of new Set([...remote.keys(),...entries().map(e=>e.key).filter(allowed)])) {
        if (!active) return
        const local=entry(key), server=remote.get(key)
        const merged=mergeEntry(local,server)!
        if (merged===server) {
          if (JSON.stringify(local)!==JSON.stringify(server)) {
            localStorage.setItem(prefix()+key,JSON.stringify(server))
            if (local?.payload.value !== server.payload.value) refresh(key)
          }
          continue
        }
        const row={user_id:id,key,payload:merged.payload,updated_at:merged.updated_at}
        const table=client.from('pikasite_projects')
        const {data,error}=await (server ? table.update(row).eq('user_id',id).eq('key',key).eq('updated_at',server.updated_at) : table.insert(row)).select('key')
        if (error || !data.length) {retry=true;continue}
        if (active && entry(key)?.updated_at===local?.updated_at)
          localStorage.setItem(prefix()+key,JSON.stringify({...merged,dirty:false}))
      }
      if (retry) throw Error('retry')
    })
    running=false
    if (!active) return
    if (!result.ok) {
      status('offline')
      clearTimeout(timer)
      timer=setTimeout(sync,delay)
      delay=Math.min(delay*2,60000)
    } else if (entries().some(e=>e.dirty)) schedule()
    else {delay=2000;status('saved')}
  }
  let imported=false
  try { importDemo(); imported=true } catch { status('offline') }
  status('saving')
  void sync()
  const offline=()=>status('offline')
  window.addEventListener('offline',offline)
  window.addEventListener('online',sync)
  function storageChange(event:StorageEvent) {
    if (!event.key?.startsWith(prefix())) return
    const key=event.key.slice(prefix().length)
    if (event.newValue && JSON.parse(event.newValue).payload.value !== (event.oldValue && JSON.parse(event.oldValue).payload.value)) refresh(key)
    schedule()
  }
  window.addEventListener('storage',storageChange)
  window.addEventListener('focus',sync)
  return ()=>{active=false;user='';window.removeEventListener('storage',storageChange);changed=undefined;clearTimeout(timer);window.removeEventListener('offline',offline);window.removeEventListener('online',sync);window.removeEventListener('focus',sync)}
}
