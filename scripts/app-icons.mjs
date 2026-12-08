// Use the same SVG geometry for the touch, launcher and maskable icons.
import { readFile, writeFile } from 'node:fs/promises'
import { DOMParser } from '@xmldom/xmldom'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import { PNG } from 'pngjs'
globalThis.DOMParser = DOMParser
const {paths} = new SVGLoader().parse(await readFile(new URL('../public/pika.svg',import.meta.url),'utf8'))
const shapes = paths.flatMap(path => path.subPaths.map(sub => ({
  points:sub.getPoints(32), color:parseInt(path.userData.style.fill.slice(1),16),
})))
for (const [size,name,scale] of [[192,'192',1],[512,'512',1],[512,'maskable',0.72]]) {
  const png = new PNG({width:size,height:size})
  // Scan-convert at double resolution for antialiased edges.
  const n=size*2
  const pixels=new Uint32Array(n*n).fill(0xfbfaf7)
  for (const {points,color} of shapes) {
    const coords=points.map(p=>({x:n*(0.5+(p.x/64-0.5)*scale),y:n*(0.5+(p.y/64-0.5)*scale)}))
    for(let y=0;y<n;y++) {
      const cuts=[]
      coords.forEach((p,i)=>{
        const q=coords[(i+1)%coords.length], line=y+0.5
        if ((p.y>line)!==(q.y>line)) cuts.push(p.x+(line-p.y)*(q.x-p.x)/(q.y-p.y))
      })
      cuts.sort((a,b)=>a-b)
      for(let i=0;i+1<cuts.length;i+=2) pixels.fill(color,y*n+Math.ceil(cuts[i]-0.5),y*n+Math.ceil(cuts[i+1]-0.5))
    }
  }
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const off=2*y*n+2*x, dest=4*(y*size+x)
    for(const [channel,shift] of [16,8,0].entries())
      png.data[dest+channel]=Math.round([off,off+1,off+n,off+n+1].reduce((sum,i)=>sum+((pixels[i]>>>shift)&255),0)/4)
    png.data[dest+3]=255
  }
  await writeFile(new URL('../public/pika-'+name+'.png',import.meta.url),PNG.sync.write(png))
}
