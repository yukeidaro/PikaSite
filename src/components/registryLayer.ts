import type {Map as GLMap} from 'maplibre-gl'
import {LOT_URL} from '../engine/lotTiles'
import {Protocol} from 'pmtiles'
import maplibregl from 'maplibre-gl'
let protocol:Protocol | undefined
export function installRegistry(map:GLMap) {
  if(!protocol){protocol=new Protocol();maplibregl.addProtocol('pmtiles',protocol.tile)}
  map.addSource('registry',{type:'vector',url:'pmtiles://'+new URL(LOT_URL,document.baseURI).href})
  const base={source:'registry','source-layer':'fude',minzoom:14}
  map.addLayer({...base,id:'registry-fill',type:'fill',paint:{'fill-color':'#ae7824','fill-opacity':0.08}},'lot-fill')
  map.addLayer({...base,id:'registry-outline',type:'line',paint:{'line-color':'#936c23','line-width':1}},'lot-fill')
  map.addLayer({...base,id:'registry-label',type:'symbol',minzoom:16,layout:{'text-field':['get','地番'],'text-font':['sans-serif'],'text-size':11},paint:{'text-halo-color':'#fff','text-halo-width':1}},'lot-fill')
}
