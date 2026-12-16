import { plantLayout } from './plant'
import { area, distance, polygon } from '@turf/turf'
import type { Feature, FeatureCollection, Polygon, Position } from 'geojson'
import type { Assumptions, Evaluation, LayoutProperties } from '../types'
import { equipmentEnvelopes } from '../engine/layout'

type Part = LayoutProperties & { base?: number; part?: string; legendColor?: string }

export const coolingFor = (a: Assumptions) => a.facilityType === 'container'
  ? a.modules.find(m => m.id === a.moduleId)?.cooling : a.coolingType

export function campus(result: Evaluation, assumptions: Assumptions, detailed = true): FeatureCollection<Polygon, Part> {
  const features: Feature<Polygon, Part>[] = []
  for (const f of result.fit.features.features) {
    const p = f.properties
    const yard = ['generator', 'substation', 'cooling'].includes(p.role)
    features.push({ ...f, properties: { ...p, height: yard ? .45 : p.height } })
    if (!yard) continue
    const peers = result.fit.features.features.filter(item => item.properties.role === p.role)
    if (p.role === 'generator' || p.role === 'substation') {
      const reserved = p.role === 'substation' ? result.fit.supplyKw / 1000 * assumptions.switchgearM2PerMw * area(f) / peers.reduce((sum, yard) => sum + area(yard), 0) : 0
      equipmentEnvelopes(f, p.role === 'generator' ? assumptions.generatorAreaM2 : assumptions.transformerAreaM2, reserved)
        .slice(0, p.units ?? 0).forEach((envelope, i) => features.push({
          ...envelope, properties: { ...p, id: `${p.id}-unit-${i}`, color: p.role === 'generator' ? '#9a7951' : '#bd873d' },
        }))
      continue
    }
  }
  const plant=assumptions.coolingPlant
  const cooling=coolingFor(assumptions)
  const plantModel=plant?.model ?? cooling ?? 'air'
  features.push(...plantLayout(result,plantModel,plant?.count).units)
  // These are display meshes only. Never pass them to capacity, setbacks or the plan editor.
  if (!detailed || result.ocean) return { type: 'FeatureCollection', features }
  const model = features.flatMap(f => parts(f, assumptions.facilityType, f.properties.role==='cooling' ? (plantModel==='water'?'water':'air') : cooling,plantModel))
  return { type: 'FeatureCollection', features: model }
}

// Local axes follow the four corners of each rotated/edited footprint. Heights
// stay inside its design envelope. Details are indicative, not vendor CAD.
function parts(f: Feature<Polygon, Part>, facility: Assumptions['facilityType'], cooling: ReturnType<typeof coolingFor>, plantModel:string) {
  const p = f.properties
  if (p.role === 'road' || (['generator', 'substation', 'cooling'].includes(p.role) && !p.id.includes('-unit-'))) return [f]
  const [a, b, , d] = f.geometry.coordinates[0]
  const w = distance(a, b, { units: 'meters' }), l = distance(a, d, { units: 'meters' })
  if (!w || !l || !p.height) return [f]
  const at = (u: number, v: number) => [a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v]
  const out: Feature<Polygon, Part>[] = []
  function add(part: string, ring: Position[], bottom: number, top: number, color: string) {
    out.push(polygon([[...ring, ring[0]]], { ...p, part, legendColor: p.color, base: p.height * bottom, height: p.height * top, color }))
  }
  function box(part: string, x: number, y: number, u: number, v: number, bottom: number, top: number, color: string) {
    add(part, [at(x,y), at(u,y), at(u,v), at(x,v)], bottom, top, color)
  }
  function drum(part: string, x: number, y: number, radius: number, bottom: number, top: number, color: string) {
    const r = radius * Math.min(w, l)
    add(part, Array.from({ length: 20 }, (_, i) => at(x + Math.cos(i * Math.PI / 10) * r / w, y + Math.sin(i * Math.PI / 10) * r / l)), bottom, top, color)
  }
  const steel = '#425666', silver = '#b7c8cd', white = '#eef2ef', dark = '#233542', teal = '#087d78'
  function fan(x: number, y: number, r: number) {
    drum('fan-rim', x, y, r, .78, .95, silver)
    drum('fan', x, y, r * .84, .95, .97, dark)
    drum('hub', x, y, r * .25, .97, 1, white)
  }
  if (p.moduleId) {
    box('shell', .012,.04,.988,.96, 0,.94, '#c4d3d7')
    for (let i = 1; i < 17; i++) {
      const x = i / 18
      box('rib', x,.018,x+.012,.982, .06,.96, '#91a6af')
    }
    if (['hitachi-ai','hitachi-server','smartmod-dx'].includes(p.moduleId)) box('joint',0,.486,1,.514,.94,1,steel)
    for (const y of [0,.93]) {
      box('rail', 0,y,1,y+.07, 0,.08, steel)
      box('rail', 0,y,1,y+.07, .92,1, teal)
    }
    for (const x of [.01,.965]) for (const y of [.06,.515]) {
      box('door', x,y,x+.025,y+.425, .08,.92, steel)
      const edge = x < .5 ? .005 : .965
      box('door-panel', edge,y+.03,edge+.03,y+.395, .12,.88, silver)
      for (const k of [.09,.31]) box('locking-bar', edge-.005,y+k,edge+.035,y+k+.023,.15,.86,steel)
      box('latch', edge-.005,y+.14,edge+.035,y+.27,.39,.435,dark)
    }
    box('service',.68,.08,.97,.92,.94,.98, cooling === 'water' ? '#26769b' : steel)
    if (cooling === 'air') for (const y of [.3,.7]) {
      drum('vent-rim',.825,y,.17,.98,.99,silver)
      drum('vent',.825,y,.14,.99,.997,dark)
      drum('vent-hub',.825,y,.04,.997,1,white)
    }
    else for (const y of [.28,.65]) box('pipe',.7,y,.94,y+.07,.98,1,white)
  } else if (p.role === 'hall' || p.role === 'admin') {
    const small = facility === 'small' || p.role === 'admin'
    box('facade',.012,.012,.988,.988,0,.9,small ? '#ccd8da' : '#86adaa')
    box('plinth',0,0,1,1,0,.08,steel)
    box('roof',0,0,1,1,.89,.93,white)
    box('roof-inset',.028,.028,.972,.972,.93,.945,small ? silver : '#658c8c')
    if (small) {
      box('glazing',.005,.005,.995,.995,.49,.71,'#345467')
      box('entrance',.37,0,.6,1,.08,.48,steel)
      box('plant-room',.08,.16,.39,.8,.945,1,white)
      for (const y of [.22,.52]) box('vent',.59,y,.87,y+.2,.945,.98,steel)
    } else {
      for (let i=1; i<8; i++) {
        const x = i / 8
        box('column',x,0,x+.014,1,.08,.89,'#dee8e6')
      }
      for (const x of [.1,.36,.62]) {
        box('service-door',x,.005,x+.17,.018,.08,.46,steel)
        for (let i=0;i<4;i++) box('shutter',x+.01,0,x+.16,.015,.1+i*.085,.165+i*.085,silver)
      }
      for (const y of [.12,.61]) {
        box('roof-bank',.09,y,.91,y+.27,.945,.97,steel)
        for (let i=0; i<6; i++) box('roof-panel',.105+i*.133,y+.02,.224+i*.133,y+.25,.97,1,'#d9e6e7')
      }
      box('service-spine',.05,.46,.95,.52,.945,.98,cooling === 'air' ? silver : '#287898')
    }
  } else if (p.role === 'cooling') {
    box('chiller',.006,.01,.994,.99,0,.8,'#467795')
    box('rim',.01,.02,.99,.98,.75,.82,white)
    if (cooling === 'water') {
      drum('tower',.5,.5,.44,.8,.92,'#80b5c9')
      fan(.5,.5,.34)
    } else {
      const banks=plantModel==='30RB120'?4:2
      for(let j=0;j<banks;j++) for (const y of [.26,.74]) fan((j+.5)/banks,y,.19)
      if (plantModel.startsWith('30RB')) {
        for (const x of [0,.994]) {
          box('end-panel',x+.001,.04,x+.005,.96,.1,.76,steel)
          for (let j=0;j<9;j++) box('air-intake',x,.12,x+.006,.88,.19+j*.057,.21+j*.057,silver)
        }
        for (const y of [0,.99]) for(let i=0;i<banks;i++){
          const start=(i+.12)/banks, end=(i+.88)/banks
          box('vent-panel',start,y+.002,end,y+.008,.16,.72,dark)
          for (let j=0;j<6;j++) box('grille',start,y,end,y+.01,.2+j*.085,.218+j*.085,silver)
        }
        for (const y of [0,.96]) for(let i=0;i<=banks;i++) box('post',i*.96/banks,y,i*.96/banks+.04,y+.04,0,.82,silver)
      }
    }
  } else if (p.role === 'generator') {
    box('genset',.08,.1,.92,.9,0,.8,'#bc8849')
    for (let i=1; i<=5; i++) box('louver',.12+i*.09,.16,.16+i*.09,.84,.8,.84,steel)
    drum('exhaust',.78,.5,.115,.8,1,dark)
  } else if (p.role === 'substation') {
    box('transformer',.12,.15,.88,.85,0,.69,'#a6793b')
    for (const y of [.08,.8]) box('radiator',.07,y,.93,y+.12,.12,.76,steel)
    for (const x of [.26,.5,.74]) drum('bushing',x,.5,.085,.69,1,white)
  } else if (p.role === 'fuel') {
    box('bund',0,0,1,1,0,.14,'#b48068')
    drum('tank',.5,.5,.45,.14,.93,'#e3b299')
    drum('hatch',.5,.5,.13,.93,1,steel)
  } else {
    for (let i=0; i<4; i++) box('battery',.02+i*.25,.06,.23+i*.25,.94,0,1,'#a898c6')
  }
  return out
}
