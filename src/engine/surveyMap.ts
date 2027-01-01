import { bbox, bboxPolygon, booleanIntersects, polygon } from '@turf/turf'
import type { Geometry, Position } from 'geojson'
import { fetchTile, loadLandUse, loadPlanning, loadZoning, worldPixel } from '../data'
import { ZONING_CATALOG } from '../config'
import { text, type HazardKey, type Lang, type Site } from '../types'
import { boundsOverlap } from './lots'
import { forestNames, type ForestResult } from './forest'
import { loadFields, type FieldResult } from './fieldMap'
import { landNames } from './landUseData'
import { regionalZoneCode, zoneNames } from './planningData'
import { zoningProperties } from '../validation'

export const width=1000, height=550
export type Frame=ReturnType<typeof surveyFrame>
export const sheetLayers = {
  0:text('位置図','Location'), 1:text('用途地域','Zoning'), 3:text('農地','Agriculture'),
  4:text('森林','Forest'), 11:text('ハザード','Hazards'), 15:text('水道台帳の照会用位置図','Water ledger lookup'),
}
export const hazardNames = {
  flood:text('洪水（想定最大規模）','Flood (maximum scenario)'), surge:text('高潮','Storm surge'),
  tsunami:text('津波','Tsunami'), debris:text('土石流','Debris flow'),
  steep:text('急傾斜地の崩壊','Steep slope failure'), landslip:text('地すべり','Landslide'),
}
export type Swatch = {label:string;color:string}
export type Surface = {canvas:HTMLCanvasElement;legend:Swatch[];missing:number;count:number;dates:string[];empty?:boolean;fields?:FieldResult;regionMissing?:boolean}
export type Background = 'seamlessphoto'|'pale'

/** One north-up Web Mercator transform for every data source, including holes in the parcel. */
export function surveyFrame(parcel:Site['polygon'],wide=false) {
  const [w,s,e,n]=bbox(parcel)
  const [x,y]=worldPixel([w,n],0), [right,bottom]=worldPixel([e,s],0)
  const scale=Math.min(2**20,width*.68/(right-x),height*.65/(bottom-y))/(wide?2:1)
  const z=Math.min(18,Math.floor(Math.log2(scale)))
  const left=(x+right)*scale/2-width/2, top=(y+bottom)*scale/2-height/2
  const project=(p:Position):[number,number]=>{
    const [a,b]=worldPixel(p,0)
    return [a*scale-left,b*scale-top]
  }
  const lon=(px:number)=>px/(256*scale)*360-180
  const lat=(py:number)=>Math.atan(Math.sinh(Math.PI*(1-2*py/(256*scale))))*180/Math.PI
  const bounds=[lon(left),lat(top+height),lon(left+width),lat(top)]
  const metresPerPixel=40075016.686*Math.cos(lat(top+height/2)*Math.PI/180)/(256*scale)
  const metres=[1,2,5,10,20,50,100,200,500,1000,2000,5000,10000].filter(m=>m<=metresPerPixel*190).at(-1) ?? 1
  return {project,z,scale,top,left,bounds,metres,bar:metres/metresPerPixel}
}

export function tilesForFrame(frame:Frame,z:number) {
  const size=256*frame.scale/2**z
  const tiles=[]
  for (let y=Math.floor(frame.top/size);y<Math.ceil((frame.top+height)/size);y++)
    for (let x=Math.floor(frame.left/size);x<Math.ceil((frame.left+width)/size);x++)
      tiles.push({x,y,left:x*size-frame.left,top:y*size-frame.top,size})
  return tiles
}

function context() {
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  return canvas.getContext('2d')!
}

export async function rasterSurface(frame:Frame,layer:Background|HazardKey,signal:AbortSignal):Promise<Surface> {
  const base=layer==='pale'||layer==='seamlessphoto'
  const z=Math.min(base?18:16,frame.z)
  const tiles=tilesForFrame(frame,z)
  const ctx=context()
  ctx.imageSmoothingEnabled=base
  const dates:string[]=[]
  let missing=0,empty=0
  await Promise.all(tiles.map(async ({x,y,left,top,size})=>{
    const {buffer,record}=await fetchTile(layer,z,x,y,signal)
    signal.throwIfAborted()
    // An official absent hazard tile is uncoloured. Transport errors are explicitly hatched.
    if (!base && record.status===404) {
      empty++
      if (record.retrievedAt) dates.push(record.retrievedAt)
      return
    }
    if (buffer) {
      const bitmap=await createImageBitmap(new Blob([buffer])).catch(()=>null)
      if (bitmap) {
        ctx.drawImage(bitmap,left,top,size+.25,size+.25)
        bitmap.close()
        if (record.retrievedAt) dates.push(record.retrievedAt)
        return
      }
    }
    missing++
    ctx.save()
    ctx.beginPath()
    ctx.rect(left,top,size,size)
    ctx.clip()
    ctx.fillStyle=base?'#e2e8f0':'#f1f5f9b0'
    ctx.fillRect(0,0,width,height)
    ctx.strokeStyle='#64748b'
    ctx.beginPath()
    for (let i=-height;i<width;i+=14) {
      ctx.moveTo(i,0)
      ctx.lineTo(i+height,height)
    }
    ctx.stroke()
    ctx.restore()
  }))
  // Some providers serve fully transparent PNGs even on an HTTP 200 response.
  const blank=!base && !missing && (empty===tiles.length || !new Uint32Array(ctx.getImageData(0,0,width,height).data.buffer).some(Boolean))
  return {canvas:ctx.canvas,legend:[],missing,count:tiles.length,dates,empty:blank}
}

function trace(ctx:CanvasRenderingContext2D,frame:Frame,rings:Position[][]) {
  ctx.beginPath()
  for (const ring of rings) {
    ring.forEach((p,i)=>i ? ctx.lineTo(...frame.project(p)) : ctx.moveTo(...frame.project(p)))
    ctx.closePath()
  }
}

const zonePalette=['#94a3b8','#2d9965','#7abd5c','#9cdab8','#bed56c','#f6d53d','#ffb738','#e4963d','#fa89c5','#da4a78','#b894fc','#449fe0','#52d6d6','#99bc7d']

export async function vectorSurface(frame:Frame,row:number,lang:Lang,region:string|undefined,city:string|undefined,forest:ForestResult|undefined,regional:boolean,site?:Site['polygon'],signal?:AbortSignal):Promise<Surface|null> {
  const ctx=context()
  const legend = new Map<string,string>()
  const viewport=bboxPolygon(frame.bounds as [number,number,number,number])
  function paint(shape:Geometry,label:string,color:string) {
    const polygons=shape.type==='MultiPolygon'?shape.coordinates:shape.type==='Polygon'?[shape.coordinates]:[]
    for (const coordinates of polygons) {
      const bounds=bbox({type:'Polygon',coordinates})
      if (!boundsOverlap(bounds,frame.bounds)) continue
      if (!legend.has(label) && !booleanIntersects(viewport,polygon(coordinates))) continue
      trace(ctx,frame,coordinates)
      ctx.fillStyle=color
      ctx.fill('evenodd')
      ctx.lineWidth=1.5
      ctx.strokeStyle='#0f172a'
      ctx.stroke()
      legend.set(label,color)
    }
  }
  let date=''
  let fields:FieldResult|undefined
  let regionMissing=false
  if (row===4) {
    if (forest?.state!=='ready') return null
    date=forest.retrievedAt
    for (const id of [8,9,10] as const) {
      const color={8:'#a5df48',9:'#22d3c5',10:'#f0abfc'}[id]
      for (const f of forest.features) if (f.properties.layer===id) paint(f.geometry,forestNames[id][lang],color)
    }
  } else if (row===3) {
    const data=region ? await loadLandUse(region).catch(()=>null) : null
    regionMissing=!data
    date=data?.retrievedAt??''
    for (const id of [5,6] as const) for (const f of data?.features??[]) {
      if (f.properties.l===id && boundsOverlap(f.bbox!,frame.bounds)) paint(f.geometry,landNames[id][lang],id===5?'#f9d85b':'#41c694')
    }
    if(site) {
      const local=await loadFields(frame.bounds,site,signal).catch(()=>null)
      signal?.throwIfAborted()
      fields=local===null?'failed':local?.status??'outside'
      for(const f of local?.fields??[]) {
        const rice=f.properties.type===100
        paint(f.geometry,(rice?text('田','Paddy'):text('畑','Other field'))[lang]+' · 2026',rice?'#4589eb':'#ea8619')
      }
    }
    if(!data && typeof fields!=='object') return null
  } else if (regional) {
    const data=await loadZoning()
    if (data.reason) throw Error(ZONING_CATALOG)
    date=data.retrievedAt
    for (const f of data.features.features) {
      const {code}=zoningProperties(f.properties)
      if (code) paint(f.geometry,zoneNames[code][lang],zonePalette[code])
    }
  } else {
    const data=city && await loadPlanning(city)
    if (!data || !data.available.includes('youto')) return null
    date=data.retrievedAt
    for (const f of data.file.features) {
      if (f.properties.t!=='youto' || !boundsOverlap(f.bbox!,frame.bounds)) continue
      const code=regionalZoneCode(f.properties.YoutoCode)
      paint(f.geometry,code ? zoneNames[code][lang] : f.properties.YoutoName || '—',zonePalette[code??0])
    }
  }
  return {canvas:ctx.canvas,legend:[...legend].map(([label,color])=>({label,color})),dates:date?[date]:[],fields,regionMissing,missing:0,count:1,empty:!legend.size}
}

export function drawSheet(canvas:HTMLCanvasElement,frame:Frame,site:Site,base:Surface,overlay:Surface|null,opacity:number) {
  const ctx=canvas.getContext('2d')!
  ctx.clearRect(0,0,width,height)
  ctx.drawImage(base.canvas,0,0)
  if (overlay) {
    ctx.globalAlpha=opacity
    ctx.drawImage(overlay.canvas,0,0)
    ctx.globalAlpha=1
  }
  drawBoundary(ctx,frame,site,!!overlay)
}

export function drawBoundary(ctx:CanvasRenderingContext2D,frame:Frame,site:Site,overlay=true) {
  trace(ctx,frame,site.polygon.geometry.coordinates)
  ctx.fillStyle=overlay?'#e11d4814':'#e11d4840'
  ctx.fill('evenodd')
  ctx.lineJoin='round'
  ctx.strokeStyle='white'
  ctx.lineWidth=7
  ctx.stroke()
  ctx.strokeStyle='#e11d48'
  ctx.lineWidth=4
  ctx.stroke()
}

export type SheetCaption = {title:string;place:string;legend:Swatch[];credits:string[]}

/**
 * One image that stands on its own once pasted into a report: the map with the red site outline, and the title,
 * legend, sources and dates drawn below it. Nothing is left to a separate caption that could get lost.
 */
export function composeSheetImage(map:HTMLCanvasElement,{title,place,legend,credits}:SheetCaption,boundary:string) {
  const pad=24, line=18, head=64
  const measure=document.createElement('canvas').getContext('2d')!
  measure.font='12px sans-serif'
  const wrap=(value:string)=>{
    const out:string[]=[]
    let current=''
    for (const char of value) {
      if (measure.measureText(current+char).width>width-2*pad && current) { out.push(current); current='' }
      current+=char
    }
    return current ? [...out,current] : out
  }
  const lines=credits.flatMap(wrap)
  const swatches=[{label:boundary,color:''},...legend]
  const rows:Swatch[][]=[[]]
  let x=pad
  for (const swatch of swatches) {
    const w=28+measure.measureText(swatch.label).width+18
    if (x+w>width-pad && rows.at(-1)!.length) { rows.push([]); x=pad }
    rows.at(-1)!.push(swatch)
    x+=w
  }
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=head+height+14+rows.length*line+10+lines.length*line+pad
  const ctx=canvas.getContext('2d')!
  ctx.fillStyle='white'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#0f172a'
  ctx.textBaseline='top'
  ctx.font='600 18px sans-serif'
  ctx.fillText(title,pad,14,width-2*pad)
  ctx.font='13px sans-serif'
  ctx.fillStyle='#334155'
  ctx.fillText(place,pad,40,width-2*pad)
  ctx.drawImage(map,0,head)
  let y=head+height+14
  ctx.font='12px sans-serif'
  for (const row of rows) {
    x=pad
    for (const {label,color} of row) {
      if (color) { ctx.fillStyle=color; ctx.fillRect(x,y+2,18,11) }
      else { ctx.strokeStyle='#e11d48'; ctx.lineWidth=2; ctx.strokeRect(x+1,y+3,16,9) }
      ctx.fillStyle='#0f172a'
      ctx.fillText(label,x+24,y)
      x+=28+ctx.measureText(label).width+18
    }
    y+=line
  }
  y+=10
  ctx.fillStyle='#475569'
  for (const value of lines) { ctx.fillText(value,pad,y); y+=line }
  return canvas
}
