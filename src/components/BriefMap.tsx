import { useLayoutEffect, useRef } from 'react'
import { centroid, buffer } from '@turf/turf'
import type { Map } from 'maplibre-gl'
import type { Site } from '../types'
import type { Callout, Section } from './siteBrief'

export function ring(site: Site, km: number) {
  const geometry = buffer(centroid(site.polygon),km,{steps:16})?.geometry
  return geometry?.type === 'Polygon' ? geometry.coordinates[0] : []
}
export function BriefMap({map,site,items,jump}:{map:Map;site:Site;items:Callout[];jump:(s:Section)=>void}) {
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = root.current!
    const paths = el.querySelectorAll('polyline')
    const labels = el.querySelectorAll('text')
    const buttons = el.querySelectorAll('button')
    const leaders = el.querySelectorAll('line')
    const rings = [1,2,4].map(km=>ring(site,km))
    const center = centroid(site.polygon).geometry.coordinates
    const project = (p:number[])=>map.project([p[0],p[1]])
    function draw() {
      rings.forEach((coords,i)=>{
        const points = coords.map(project)
        paths[i].setAttribute('points',points.map(p=>p.x+','+p.y).join(' '))
        if (!points.length) return
        labels[i].setAttribute('x',String(points[8].x)); labels[i].setAttribute('y',String(points[8].y))
      })
      const parcel = site.polygon.geometry.coordinates[0].map(project)
      const left=Math.min(...parcel.map(p=>p.x)),right=Math.max(...parcel.map(p=>p.x))
      const top=Math.min(...parcel.map(p=>p.y)),bottom=Math.max(...parcel.map(p=>p.y))
      const origin = project(center)
      const bounds = el.getBoundingClientRect()
      const occupied = [{left,right,top,bottom}]
      for (const control of map.getContainer().querySelectorAll('.maplibregl-ctrl')) {
        const rect = control.getBoundingClientRect()
        occupied.push({left:rect.left-bounds.left,right:rect.right-bounds.left,top:rect.top-bounds.top,bottom:rect.bottom-bounds.top})
      }
      const clamp = (v:number,min:number,max:number)=>Math.max(min,Math.min(max,v))
      buttons.forEach((button,i)=>{
        const anchor = project(items[i].point ?? center)
        const ax = clamp(anchor.x,2,bounds.width-2), ay = clamp(anchor.y,2,bounds.height-2)
        const heading = Math.atan2(anchor.y-origin.y,anchor.x-origin.x)
        const outside = ax !== anchor.x || ay !== anchor.y
        button.dataset.tick = outside ? ['→','↘','↓','↙','←','↖','↑','↗'][(Math.round(Math.atan2(anchor.y-ay,anchor.x-ax)*4/Math.PI)+8)%8] : ''
        const w = button.offsetWidth, h = button.offsetHeight
        button.style.visibility = leaders[i].style.visibility = 'hidden'
        for (let gap=10; gap<Math.max(bounds.width,bounds.height); gap+=h+6) {
          for (const turn of [0,1,-1,2,-2,3,-3,4]) {
            const angle = heading+turn*Math.PI/4
            const x = clamp(ax+Math.cos(angle)*(w/2+gap)-w/2,5,bounds.width-w-5)
            const y = clamp(ay+Math.sin(angle)*(h/2+gap)-h/2,5,bounds.height-h-5)
            if (occupied.some(r=>x+w+4>r.left && x-4<r.right && y+h+4>r.top && y-4<r.bottom)) continue
            occupied.push({left:x,right:x+w,top:y,bottom:y+h})
            button.style.left=x+'px'
            button.style.top=y+'px'
            button.style.visibility=leaders[i].style.visibility='visible'
            for (const [key,value] of Object.entries({x1:clamp(ax,x,x+w),y1:clamp(ay,y,y+h),x2:ax,y2:ay})) leaders[i].setAttribute(key,String(value))
            return
          }
        }
      })
    }
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    buttons.forEach(button=>observer.observe(button))
    draw(); map.on('move',draw)
    return ()=>{observer.disconnect();map.off('move',draw)}
  },[map,site,items])
  return <div className="brief-overlay" ref={root}><svg aria-hidden="true">{[1,2,4].map(k=><g key={k}><polyline/><text>{k} km</text></g>)}{items.map((_,i)=><line key={i}/>)}</svg>{items.map((item,i)=><button key={i} title={item.label} onClick={()=>jump(item.section)}>{item.label}</button>)}</div>
}
