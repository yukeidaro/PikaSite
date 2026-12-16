import { distance, polygon } from '@turf/turf'
import type { Feature, Polygon } from 'geojson'
import type { Assumptions, Evaluation, LayoutProperties } from '../types'

// DIM-UNIT values from the plan / front / right-end Carrier 30RB DXFs.
// Use a conservative 1.83 m envelope on every side for this layout check only.
export const cad = {
  '30RB060': { length:2.394, width:2.235, height:2.283, files:['7ac4ed1c87fc4063','3838ee33224cdd89','3ded2002788d6611'] },
  '30RB120': { length:4.782, width:2.235, height:2.283, files:['3812cd0eb97bed0c','165177a4fbb121bd','1186eeed43011eb3'] },
}
export type Plant = NonNullable<Assumptions['coolingPlant']>
export function plantLayout(result:Evaluation, model:Plant['model'], requested?:number) {
  const spec = model==='air'||model==='water' ? undefined : cad[model]
  const yards = result.fit.features.features.filter(f=>f.properties.role==='cooling')
  const grids = yards.map(f=>{
    const [a,b,,d] = f.geometry.coordinates[0]
    const w = distance(a,b,{units:'meters'}), h = distance(a,d,{units:'meters'})
    const cols = Math.floor(w/(spec ? spec.length+3.66 : 4))
    const rows = Math.floor(h/(spec ? spec.width+3.66 : 4))
    return {a,b,d,f,w,h,cols,limit:cols*rows,used:0}
  })
  const max = Math.min(48,grids.reduce((sum,g)=>sum+g.limit,0))
  const count = Math.min(requested ?? yards.length*4,max)
  const units:Feature<Polygon,LayoutProperties>[] = []
  for(let i=0;i<count;i++) {
    const g=grids.filter(x=>x.used<x.limit).sort((x,y)=>x.used-y.used)[0]
    g.used++
  }
  for(const {a,b,d,f,w,h,cols,used} of grids){
    if (!used) continue
    const columns=Math.min(cols, Math.max(Math.ceil(used/Math.floor(h/(spec ? spec.width+3.66 : 4))),Math.ceil(Math.sqrt(used*w/h))))
    const rows=Math.ceil(used/columns)
    const at=(u:number,v:number)=>[a[0]+(b[0]-a[0])*u+(d[0]-a[0])*v,a[1]+(b[1]-a[1])*u+(d[1]-a[1])*v]
    for(let i=0;i<used;i++){
      const x=(i%columns+.5)/columns, y=(Math.floor(i/columns)+.5)/rows
      const dx=spec?spec.length/(2*w):.34/columns, dy=spec?spec.width/(2*h):.32/rows
      units.push(polygon([[at(x-dx,y-dy),at(x+dx,y-dy),at(x+dx,y+dy),at(x-dx,y+dy),at(x-dx,y-dy)]],
        {...f.properties,id:f.properties.id+'-unit-'+i,height:spec?.height??f.properties.height,color:'#497b9b'}))
    }
  }
  return {units,max,count,spec}
}
