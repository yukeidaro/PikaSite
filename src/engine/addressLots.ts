import type { Site } from '../types'

export function addressRegion(address?: string) {
  const parts = address?.trim().match(/^(東京都|北海道|京都府|大阪府|.{2,3}?県)(.+)$/)
  if (!parts) return undefined
  const [,prefecture,rest] = parts
  const district = rest.match(/^(.+?郡)([^郡]+?[町村])/)
  const municipality = district?.[2] ?? rest.match(/^(.+?(?:[市町村]?市(?:[^市区町村]+区)?|区|町|村))/)?.[1]
  if (!municipality) return undefined
  return {prefecture,municipality,prefix:prefecture+(district?.[1] ?? '')+municipality}
}

export function geocoderLocality(address:string) {
  // A 字 immediately after the municipality can introduce the 大字 itself.
  const prefix = addressRegion(address)?.prefix ?? address.match(/^.+?[市区町村](?=字)/)?.[0] ?? ''
  const locality = address.slice(prefix.length).replace(/^字/,'')
  return prefix+locality.replace(/([^大])(?:小字|字).+$/, '$1')
}

export function lotSearchPlaceLabel(title:string,address:string,lot:string) {
  return [...new Set([title,address])].join(' · ')+' '+lot
}

export function withRegion(value:string,region:ReturnType<typeof addressRegion>) {
  if (!region || !value) return value
  const entered = addressRegion(value)
  if (entered) {
    if (entered.prefecture === region.prefecture && entered.municipality === region.municipality
      && entered.prefix === entered.prefecture+entered.municipality) return region.prefix+value.slice(entered.prefix.length)
    return value
  }
  const districtAndCity = region.prefix.slice(region.prefecture.length)
  if (value.startsWith(districtAndCity)) return region.prefecture+value
  if (value.startsWith(region.municipality)) return region.prefix+value.slice(region.municipality.length)
  return region.prefix+value
}

export function sitePlace(site: Site, lang: 'ja' | 'en') {
  const supplied = parcelAddress(site)
  const locality = displayLocality(site.reverseLocality)
  const region = addressRegion(locality) || addressRegion(site.municipality?.ja) || addressRegion(site.location.ja)
  if (site.addressText?.trim()) return withRegion(supplied,region)
  return [locality ? withRegion(locality,region) : site.location[lang], site.lotText].filter(Boolean).join(' ')
}

export function addressLots(query: string) {
  const value = query.trim()
  const suffix = value.match(/[0-9０-９]+(?:番地?|[-－−ー][0-9０-９])[0-9０-９の番地\s,、，－−ー-]*(?:(?:ほか|外)\s*[0-9０-９]+\s*筆)?$/u)
  if (suffix?.index !== undefined) return { addressText: value.slice(0, suffix.index).trim(), lotText: suffix[0].trim() }
  const numeric = value.match(/(?:^|\s)([0-9０-９]+(?:[,、，]\s*[0-9０-９]+)*(?:\s*(?:ほか|外)\s*[0-9０-９]+筆)?)$/)
  if (numeric?.index !== undefined) return {addressText:value.slice(0,numeric.index).trim(),lotText:numeric[1]}
  const other = value.match(/(?:ほか|外)\s*[0-9０-９]+\s*筆$/)
  if (other?.index !== undefined) return {addressText:value.slice(0,other.index).trim(),lotText:other[0]}
  if (/字/.test(value)) return { addressText: value, lotText: '' }
  return null
}

export function importedAddress(name: string, file: string) {
  const parse = (value:string) => addressLots(value) ?? (/^[^_]+[市区町村][^_]+$/.test(value) ? {addressText:value.trim(),lotText:''} : null)
  const fileStem = file.replace(/\.[^.]+$/, '')
  const feature = name.trim() && name !== fileStem && !/\.(?:km[lz]|geojson|json)$/i.test(name) ? parse(name) : null
  if (feature) return { ...feature, addressFromFile: false }
  const stem = fileStem.replace(/^site\d*[_ -]+/i, '')
  const count = stem.match(/[_ ]+((?:ほか|外)?[0-9０-９]+筆)$/)
  const parsed = parse(count ? stem.slice(0,count.index) : stem)
  return { addressText: parsed?.addressText || '', lotText: parsed?.lotText || count?.[1] || '', addressFromFile: true }
}

export function combinedAddressName(names:string[],file:string) {
  const parts = names.map(name=>importedAddress(name,file))
  if (!parts.length || parts.some(p=>p.addressFromFile || p.addressText !== parts[0].addressText)) return file
  return [parts[0].addressText,[...new Set(parts.flatMap(p=>p.lotText.split(/[,、，]/)).filter(Boolean))].join(',')].filter(Boolean).join(' ')
}

// Earlier imports copied the filename stem into the address. Match that exact provenance only.
export function restoreImport(site:Site):Site {
  if (site.addressFromFile !== undefined) return site
  const file = site.boundaryBasis?.ja.split(' · 全')[0]
  if (!file || !/\.(kml|kmz|geojson|json)$/i.test(file)) return site
  const old = addressLots(file.replace(/\.[^.]+$/, ''))
  if (!old || old.addressText !== site.addressText || old.lotText !== (site.lotText ?? '')) return site
  return {...site,...importedAddress(site.name.ja,file)}
}

export function parcelAddress(site: Pick<Site, 'addressText' | 'lotText'>) {
  return [site.addressText, site.lotText].filter(Boolean).join(' ')
}

export function displayLocality(raw?: string) {
  if (!raw) return ''
  const match = raw.trim().match(/^(.*?)\s*\((\d{5})\)$/)
  if (!match) return raw.trim()
  return match[2] === '12231' && !match[1].startsWith('千葉県') ? withRegion(match[1],addressRegion('千葉県印西市')) : match[1]
}
