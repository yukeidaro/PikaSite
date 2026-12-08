type Box = Pick<DOMRect,'left'|'right'|'top'|'bottom'|'width'|'height'>

export function visiblePadding(canvas:Box, viewport:{top:number;bottom:number}, overlays:Box[]) {
  let top = Math.max(canvas.top,viewport.top)
  let bottom = Math.min(canvas.bottom,viewport.bottom)
  for (const box of overlays) {
    const overlap = Math.min(box.right,canvas.right) - Math.max(box.left,canvas.left)
    if (!box.height || overlap < canvas.width/2 || box.bottom <= top || box.top >= bottom) continue
    if (box.top <= top) top = Math.min(bottom,box.bottom)
    else bottom = box.top
  }
  // A hidden canvas will be fitted by ResizeObserver when space becomes available.
  if (bottom <= top || !canvas.width) return undefined
  const vertical = Math.min((bottom-top)*.16,80)
  const horizontal = Math.min(canvas.width*.1,80)
  return {top:top-canvas.top+vertical,bottom:canvas.bottom-bottom+vertical,left:horizontal,right:horizontal}
}
