import type {Map,GeoJSONSource} from 'maplibre-gl'
import {lotKey,type RegistryLot} from '../engine/lotSearch'
export function showResults(map:Map,lots:RegistryLot[],selected:string[]) {
  if(!map.getLayer('result-fill')){
    map.addLayer({id:'result-fill',type:'fill',source:'registry-results',paint:{'fill-color':'#14927c','fill-opacity':['case',['get','selected'],0.35,0.1]}},'site-fill')
    map.addLayer({id:'result-outline',type:'line',source:'registry-results',paint:{'line-color':'#176457','line-width':2}},'site-fill')
    map.addLayer({id:'result-label',type:'symbol',source:'registry-results',layout:{'text-field':['get','地番'],'text-font':['sans-serif'],'text-size':12},paint:{'text-halo-color':'#fff','text-halo-width':1}},'site-fill')
  }
  map.getSource<GeoJSONSource>('registry-results')?.setData({type:'FeatureCollection',features:lots.map(f=>({...f,properties:{...f.properties,selected:selected.includes(lotKey(f.properties))}}))})
}
