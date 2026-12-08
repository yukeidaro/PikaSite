import { useState, type ReactNode } from 'react'

import { Icon } from './ui'

export function BriefSection({id,heading,children,initial=false,className=''}:{id:string;heading:ReactNode;children:ReactNode;initial?:boolean;className?:string}) {
  const key='pikasite.section.'+id
  const [open,setOpen]=useState(()=>{try {const stored=sessionStorage.getItem(key);return stored===null ? initial : stored==='true'} catch {return initial}})
  return <details id={'brief-'+id} open={open} className={className} onToggle={e=>{
    const value=e.currentTarget.open
    setOpen(value)
    try {sessionStorage.setItem(key,String(value))} catch { /* Storage may be unavailable. */ }
  }}><summary>{heading}<Icon name="chevron" size={14} /></summary>{children}</details>
}
