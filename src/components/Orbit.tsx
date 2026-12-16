import { useEffect, useState } from 'react'
import type { Map as GLMap } from 'maplibre-gl'
import { text, type Lang } from '../types'

export function Orbit({map,lng,lat,lang}:{map:GLMap;lng:number;lat:number;lang:Lang}) {
  const [rotate,setRotate]=useState(true)
  const [angle,setAngle]=useState(0)
  useEffect(()=>{
    const update=()=>setAngle((Math.round(map.getBearing())+360)%360)
    update()
    map.on('rotate',update)
    return ()=>{map.off('rotate',update)}
  },[map])
  useEffect(()=>{
    if(!rotate) return
    const canvas=map.getCanvas()
    const pan=map.dragPan.isEnabled()
    map.dragPan.disable()
    let start:{x:number;y:number;b:number;p:number;id:number}|undefined
    let moved=false
    function down(e:PointerEvent){
      if(!e.isPrimary){start=undefined;return}
      if(e.button!==0||e.ctrlKey) return
      moved=false
      start={x:e.clientX,y:e.clientY,b:map.getBearing(),p:map.getPitch(),id:e.pointerId}
    }
    function move(e:PointerEvent){
      if(!start||e.pointerId!==start.id) return
      const dx=e.clientX-start.x,dy=e.clientY-start.y
      if(!moved && Math.hypot(dx,dy)<5) return
      moved=true
      canvas.setPointerCapture(e.pointerId)
      map.easeTo({around:[lng,lat],bearing:start.b+dx*360/Math.min(660,canvas.clientWidth),pitch:Math.min(70,Math.max(5,start.p-dy*.26)),duration:0})
    }
    function end(){start=undefined}
    function click(e:MouseEvent){if(moved){e.stopImmediatePropagation();moved=false}}
    canvas.addEventListener('pointerdown',down)
    canvas.addEventListener('pointermove',move)
    canvas.addEventListener('pointerup',end)
    canvas.addEventListener('pointercancel',end)
    canvas.addEventListener('click',click,true)
    canvas.classList.add('orbit-drag')
    return ()=>{
      if(pan)map.dragPan.enable()
      canvas.classList.remove('orbit-drag')
      canvas.removeEventListener('pointerdown',down)
      canvas.removeEventListener('pointermove',move)
      canvas.removeEventListener('pointerup',end)
      canvas.removeEventListener('pointercancel',end)
      canvas.removeEventListener('click',click,true)
    }
  },[map,rotate,lng,lat])
  return <div className="orbit-strip">
    <button aria-pressed={rotate} onClick={()=>setRotate(!rotate)}>{rotate?text('ドラッグで回転','Drag to rotate')[lang]:text('ドラッグで移動','Drag to pan')[lang]}</button>
    <input type="range" min="0" max="359" value={angle} aria-label={text('360度回転','360° rotation')[lang]} onChange={e=>map.easeTo({around:[lng,lat],bearing:+e.target.value,duration:0})}/>
    <output>{angle}°</output>
  </div>
}
