import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { tiled, type Textures } from './textures'
import type { Unit } from './scene'

// Concept models drawn inside each layout footprint. Proportions follow typical equipment, and sizes come
// from the layout (and from catalog dimensions where a product is chosen). They are not manufacturer CAD.

export type Kit = ReturnType<typeof kit>

export function kit(tex: Textures) {
  const std = (color: string, roughness = .55, metalness = .1, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra })
  const cache = new Map<string, THREE.Material>()
  // Tiled surfaces get one material per repeat so ribs, panels and gravel keep their real size on every piece.
  const surface = (name: keyof Textures, u: number, v: number, make: (map: THREE.Texture) => THREE.Material) => {
    const key = `${name}:${u.toFixed(1)}:${v.toFixed(1)}`
    if (!cache.has(key)) cache.set(key, make(tiled(tex[name], u, v)))
    return cache.get(key)!
  }
  const geometries = new Map<string, THREE.BufferGeometry>()
  const boxGeometry = (w: number, h: number, l: number) => {
    const key = `${w.toFixed(2)}:${h.toFixed(2)}:${l.toFixed(2)}`
    if (!geometries.has(key)) geometries.set(key, new THREE.BoxGeometry(w, h, l))
    return geometries.get(key)!
  }
  return {
    tex, boxGeometry,
    dark: std('#2a3137', .6, .4), steel: std('#7f8990', .42, .55), frame: std('#3b4650', .5, .45),
    beige: std('#bdb49b', .55, .25), white: std('#eeefeb', .5, .1), roof: std('#8d9496', .85), coping: std('#cfd4d4', .4, .5), base: std('#5b6266', .8),
    glass: std('#27445a', .08, .6, { envMapIntensity: 1.4 }), porcelain: std('#6e4c3b', .28),
    blade: std('#1c2125', .5, .3), pipe: std('#4d7ca3', .4, .3), insulation: std('#d8dbdc', .7),
    light: std('#22c55e', .4, 0, { emissive: new THREE.Color('#22c55e'), emissiveIntensity: 2 }),
    sign: std('#f2c230', .5), radiator: std('#6f7a81', .45, .55),
    grill: new THREE.MeshStandardMaterial({ map: tex.grill, transparent: true, alphaTest: .35, side: THREE.DoubleSide, roughness: .5, metalness: .4 }),
    ribbed: (u: number, color = '#e3e6e5') => surface('ribs', u, 1, map => std(color, .48, .35, { normalMap: map, normalScale: new THREE.Vector2(.9, .9) })),
    concrete: (u: number, v: number) => surface('concrete', u, v, map => std('#ffffff', .92, 0, { map })),
    gravel: (u: number, v: number) => surface('gravel', u, v, map => std('#ffffff', .98, 0, { map })),
    asphalt: (u: number, v: number) => surface('asphalt', u, v, map => std('#ffffff', .95, 0, { map })),
    facade: (u: number, v: number) => surface('facade', u, v, map => std('#ffffff', .6, .2, { map })),
    windows: (u: number, v: number) => surface('windows', u, v, map => std('#ffffff', .35, .25, { map })),
    louver: (u: number, v: number) => surface('louver', u, v, map => std('#ffffff', .55, .35, { map })),
    coil: (u: number, v: number) => surface('coil', u, v, map => std('#ffffff', .5, .45, { map, side: THREE.DoubleSide })),
  }
}

type Out = { group: THREE.Group; spinners: THREE.Object3D[] }

function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x: number, y: number, z: number, shadow = true) {
  const m = new THREE.Mesh(geometry, material)
  m.position.set(x, y, z)
  m.castShadow = shadow
  m.receiveShadow = true
  parent.add(m)
  return m
}

const cylinder = (r: number, h: number, sides = 20) => new THREE.CylinderGeometry(r, r, h, sides)

/** A fan: shroud, guard and three blades that turn. */
function fan(k: Kit, parent: THREE.Object3D, x: number, y: number, z: number, r: number, spinners: THREE.Object3D[]) {
  mesh(parent, new THREE.CylinderGeometry(r * 1.08, r * 1.08, .22, 24, 1, true), k.frame, x, y + .11, z)
  const rotor = new THREE.Group()
  rotor.position.set(x, y + .12, z)
  for (let i = 0; i < 3; i++) {
    const blade = mesh(rotor, k.boxGeometry(r * .92, .02, r * .26), k.blade, Math.cos(i * 2.094) * r * .46, 0, Math.sin(i * 2.094) * r * .46, false)
    blade.rotation.y = -i * 2.094
    blade.rotation.x = .35
  }
  mesh(rotor, cylinder(r * .16, .1, 12), k.dark, 0, 0, 0, false)
  parent.add(rotor)
  spinners.push(rotor)
  const guard = mesh(parent, new THREE.CircleGeometry(r * 1.05, 24), k.grill, x, y + .23, z, false)
  guard.rotation.x = -Math.PI / 2
}

/** Steel box on plinths with corner posts, rails, end doors and either condensers or chilled-water pipes. */
function container(k: Kit, g: THREE.Group, L: number, W: number, H: number, water: boolean, spinners: THREE.Object3D[], kind: 'it' | 'battery') {
  const plinth = .3, top = plinth + H
  for (const x of [-L / 2 + .4, 0, L / 2 - .4]) for (const z of [-W / 2 + .3, W / 2 - .3]) mesh(g, k.boxGeometry(.6, plinth, .6), k.concrete(.3, .3), x, plinth / 2, z)
  mesh(g, k.boxGeometry(L - .06, H - .06, W - .06), k.ribbed(L / .3, kind === 'battery' ? '#f1f2ef' : '#dfe3e4'), 0, plinth + H / 2, 0)
  const post = k.boxGeometry(.17, H, .17)
  for (const x of [-L / 2, L / 2]) for (const z of [-W / 2, W / 2]) mesh(g, post, k.frame, x, plinth + H / 2, z)
  for (const y of [plinth + .08, top - .08]) for (const z of [-W / 2, W / 2]) mesh(g, k.boxGeometry(L, .16, .16), k.frame, 0, y, z)
  for (const y of [plinth + .08, top - .08]) for (const x of [-L / 2, L / 2]) mesh(g, k.boxGeometry(.16, .16, W), k.frame, x, y, 0)
  // Double doors with locking bars at the +x end.
  for (const z of [-W / 4, W / 4]) mesh(g, k.boxGeometry(.05, H - .45, W / 2 - .12), k.ribbed(4, kind === 'battery' ? '#e9ebe8' : '#d6dbdd'), L / 2 + .02, plinth + H / 2, z)
  const bar = cylinder(.025, H - .55, 8)
  for (const z of [-W * .36, -W * .12, W * .12, W * .36]) mesh(g, bar, k.steel, L / 2 + .07, plinth + H / 2, z, false)
  mesh(g, k.boxGeometry(.04, .12, .12), k.light, L / 2 + .06, top - .45, W / 2 - .3, false)
  if (kind === 'battery') {
    // Wall-mounted air conditioner at the other end and a hazard sign beside the doors.
    mesh(g, k.boxGeometry(.5, 1.3, Math.min(1.1, W * .5)), k.white, -L / 2 - .25, plinth + H * .55, 0)
    mesh(g, k.boxGeometry(.52, .9, Math.min(.8, W * .36)), k.louver(1, 1), -L / 2 - .26, plinth + H * .55, 0, false)
    mesh(g, k.boxGeometry(.02, .4, .4), k.sign, L / 2 + .06, plinth + H * .62, -W * .36 - .3, false)
    return
  }
  mesh(g, k.boxGeometry(1.6, 1.1, .03), k.louver(1.5, 1), -L / 2 + 1.4, plinth + H * .6, -W / 2 - .03, false)
  if (water) {
    for (const z of [-W * .22, W * .22]) {
      const pipe = mesh(g, cylinder(.14, L * .9, 14), z < 0 ? k.pipe : k.insulation, 0, top + .32, z)
      pipe.rotation.z = Math.PI / 2
    }
    for (let x = -L * .4; x <= L * .4; x += L * .2) mesh(g, k.boxGeometry(.08, .3, W * .6), k.frame, x, top + .15, 0, false)
    return
  }
  const units = Math.max(1, Math.floor(L / 4))
  for (let i = 0; i < units; i++) {
    const x = -L / 2 + (i + .5) * L / units
    mesh(g, k.boxGeometry(1.7, .85, Math.min(1.5, W * .6)), k.white, x, top + .43, 0)
    fan(k, g, x, top + .86, 0, Math.min(.55, W * .22), spinners)
  }
}

/** Data hall: panelled walls, parapet, louvre bands, rooftop air handlers, a loading dock and an entrance. */
function hall(k: Kit, g: THREE.Group, L: number, W: number, H: number, spinners: THREE.Object3D[], office: boolean) {
  const sideLong = office ? k.windows(L / 8, Math.max(1, Math.round(H / 3.8))) : k.facade(L / 16, H / 8)
  const sideShort = office ? k.windows(W / 8, Math.max(1, Math.round(H / 3.8))) : k.facade(W / 16, H / 8)
  mesh(g, k.boxGeometry(L, H, W), [sideShort, sideShort, k.roof, k.roof, sideLong, sideLong], 0, H / 2, 0)
  // Concrete base band and a metal-capped parapet that hides the roof plant from the street.
  mesh(g, k.boxGeometry(L + .08, .7, W + .08), k.base, 0, .35, 0, false)
  const lip = 1.1
  for (const z of [-W / 2 + .12, W / 2 - .12]) mesh(g, k.boxGeometry(L, lip, .25), sideLong, 0, H + lip / 2, z)
  for (const x of [-L / 2 + .12, L / 2 - .12]) mesh(g, k.boxGeometry(.25, lip, W), sideShort, x, H + lip / 2, 0)
  for (const z of [-W / 2 + .12, W / 2 - .12]) mesh(g, k.boxGeometry(L + .1, .12, .4), k.coping, 0, H + lip + .06, z, false)
  for (const x of [-L / 2 + .12, L / 2 - .12]) mesh(g, k.boxGeometry(.4, .12, W + .1), k.coping, x, H + lip + .06, 0, false)
  // Roof walkway pads between the rooftop units.
  mesh(g, k.boxGeometry(L * .9, .05, 1.2), k.concrete(L / 4, .5), 0, H + .03, 0, false)
  // Entrance: glass doors under a canopy on the west end.
  mesh(g, k.boxGeometry(.06, 2.7, Math.min(3.2, W * .3)), k.glass, -L / 2 - .03, 1.35, 0, false)
  mesh(g, k.boxGeometry(1.8, .25, Math.min(4.4, W * .4)), k.frame, -L / 2 - .9, 3.1, 0)
  if (office) return
  // Louvre bands along both long walls.
  const bands = Math.max(1, Math.floor(L / 18))
  for (let i = 0; i < bands; i++) for (const z of [-W / 2 - .03, W / 2 + .03]) {
    mesh(g, k.boxGeometry(2.6, H * .5, .05), k.louver(1, H * .5 / 2.6), -L / 2 + (i + .5) * L / bands, H * .45, z, false)
  }
  // Loading dock on the south side.
  const dock = Math.min(4.5, H * .6)
  mesh(g, k.boxGeometry(4, dock, .06), k.louver(1, dock / 4), L * .3, dock / 2, W / 2 + .04, false)
  mesh(g, k.boxGeometry(6, .3, 2.4), k.frame, L * .3, dock + .4, W / 2 + 1.2)
  mesh(g, k.boxGeometry(6, 1.1, 2), k.concrete(2, 1), L * .3, .55, W / 2 + 1)
  // Rooftop units in rows, each with two fans.
  const count = Math.max(3, Math.min(36, Math.round(L * W / 110)))
  const rows = W > 24 ? 2 : 1, perRow = Math.ceil(count / rows)
  for (let r = 0; r < rows; r++) for (let i = 0; i < perRow; i++) {
    const x = -L / 2 + (i + .5) * L / perRow, z = rows === 1 ? 0 : (r ? 1 : -1) * W * .22
    mesh(g, k.boxGeometry(Math.min(4.2, L / perRow * .7), 1.7, 2.3), k.white, x, H + .85, z)
    for (const dx of [-.9, .9]) fan(k, g, x + dx * Math.min(1, L / perRow / 5), H + 1.7, z, .6, spinners)
  }
}

/** Standby generator: skid tank, acoustic enclosure, radiator louvre and a roof silencer with its stack. */
function generator(k: Kit, g: THREE.Group, L: number, W: number, H: number) {
  const gl = L * .82, gw = W * .62, gh = Math.min(Math.max(H, 2.6), 4)
  mesh(g, k.boxGeometry(gl, .55, gw), k.dark, 0, .275, 0)
  mesh(g, k.boxGeometry(gl - .2, gh - .55, gw - .2), k.beige, 0, .55 + (gh - .55) / 2, 0)
  for (const x of [-gl / 2 + .02, gl / 2 - .02]) mesh(g, k.boxGeometry(.06, (gh - .55) * .7, gw * .8), k.louver(1, 1.5), x + Math.sign(x) * .1, .55 + (gh - .55) / 2, 0, false)
  for (let x = -gl * .3; x <= gl * .3; x += gl * .3) for (const z of [-gw / 2 + .08, gw / 2 - .08]) mesh(g, k.boxGeometry(.02, gh - .9, .04), k.frame, x, .55 + (gh - .55) / 2, z + Math.sign(z) * .05, false)
  const silencer = mesh(g, cylinder(.36, gl * .45, 18), k.steel, -gl * .1, gh + .55, 0)
  silencer.rotation.z = Math.PI / 2
  for (const x of [-gl * .25, gl * .05]) mesh(g, k.boxGeometry(.12, .45, .5), k.frame, x, gh + .2, 0, false)
  mesh(g, cylinder(.17, 1.6, 14), k.steel, gl * .14, gh + 1.25, 0)
  mesh(g, cylinder(.24, .08, 14), k.dark, gl * .14, gh + 2.1, 0)
}

/** Oil-filled transformer: tank on rails, radiator banks, porcelain bushings and a conservator. */
function transformer(k: Kit, g: THREE.Group, L: number, W: number, H: number) {
  const tl = Math.max(1.6, L * .5), tw = Math.max(1.2, W * .4), th = Math.min(Math.max(H * .6, 2.2), 3.4)
  for (const z of [-tw * .3, tw * .3]) mesh(g, k.boxGeometry(tl * 1.1, .25, .3), k.dark, 0, .125, z)
  mesh(g, k.boxGeometry(tl, th, tw), k.steel, 0, .25 + th / 2, 0)
  // Radiator fins merged into one mesh per side.
  const fins: THREE.BufferGeometry[] = []
  const finCount = Math.max(6, Math.floor(tl * .8 / .16))
  for (const side of [-1, 1]) for (let i = 0; i < finCount; i++) {
    fins.push(new THREE.BoxGeometry(.04, th * .78, .75).translate(-tl * .4 + i * tl * .8 / (finCount - 1), .25 + th / 2, side * (tw / 2 + .45)))
  }
  mesh(g, mergeGeometries(fins), k.radiator, 0, 0, 0)
  for (const side of [-1, 1]) for (const y of [.35 + th * .1, .15 + th * .9]) {
    const header = mesh(g, cylinder(.07, tl * .82, 10), k.radiator, 0, y, side * (tw / 2 + .45), false)
    header.rotation.z = Math.PI / 2
  }
  // High-voltage bushings: stacked porcelain sheds with a terminal cap.
  const shed = cylinder(.17, .09, 16), core = cylinder(.1, .09, 12)
  for (const x of [-tl * .3, 0, tl * .3]) {
    for (let i = 0; i < 7; i++) mesh(g, i % 2 ? core : shed, k.porcelain, x, .25 + th + .08 + i * .09, -tw * .15, false)
    mesh(g, cylinder(.05, .3, 8), k.steel, x, .25 + th + .85, -tw * .15, false)
  }
  for (const x of [-tl * .3, -tl * .1, tl * .1, tl * .3]) for (let i = 0; i < 3; i++) mesh(g, i % 2 ? core : shed, k.porcelain, x * .9, .25 + th + .06 + i * .07, tw * .25, false)
  const tank = mesh(g, cylinder(.34, tw * .95, 18), k.steel, -tl * .42, .25 + th + .75, 0)
  tank.rotation.x = Math.PI / 2
  for (const z of [-tw * .3, tw * .3]) mesh(g, k.boxGeometry(.08, .6, .08), k.frame, -tl * .42, .25 + th + .3, z, false)
}

/** Air-cooled chiller: base frame, V-shaped coils on both sides, end panels and a row of top fans. */
function chiller(k: Kit, g: THREE.Group, L: number, W: number, H: number, spinners: THREE.Object3D[]) {
  const h = Math.min(Math.max(H, 1.8), 3)
  mesh(g, k.boxGeometry(L, .2, W), k.frame, 0, .1, 0)
  for (const x of [-L / 2 + .06, L / 2 - .06]) mesh(g, k.boxGeometry(.12, h - .2, W), k.white, x, .2 + (h - .2) / 2, 0)
  const coilHeight = h - .45, lean = .18
  for (const side of [-1, 1]) {
    const coil = mesh(g, new THREE.PlaneGeometry(L - .2, coilHeight / Math.cos(lean)), k.coil(L / 1.2, 1), 0, .3 + coilHeight / 2, side * (W / 2 - .12 - Math.tan(lean) * coilHeight / 2), false)
    coil.rotation.y = side > 0 ? 0 : Math.PI
    coil.rotation.x = side * lean * -1
  }
  mesh(g, k.boxGeometry(L, .12, W), k.white, 0, h, 0)
  const rows = W > 1.9 ? 2 : 1, perRow = Math.max(1, Math.round(L / 1.15))
  const r = Math.min(.48, L / perRow * .42, W / rows * .4)
  for (let row = 0; row < rows; row++) for (let i = 0; i < perRow; i++) {
    fan(k, g, -L / 2 + (i + .5) * L / perRow, h + .06, rows === 1 ? 0 : (row ? 1 : -1) * W / 4, r, spinners)
  }
}

/** Diesel storage in a concrete bund: a horizontal tank on saddles, or a vertical tank on a square yard. */
function fuel(k: Kit, g: THREE.Group, L: number, W: number, H: number) {
  const wall = .9
  for (const z of [-W / 2 + .1, W / 2 - .1]) mesh(g, k.boxGeometry(L, wall, .2), k.concrete(L / 3, .3), 0, wall / 2, z)
  for (const x of [-L / 2 + .1, L / 2 - .1]) mesh(g, k.boxGeometry(.2, wall, W), k.concrete(W / 3, .3), x, wall / 2, 0)
  mesh(g, k.boxGeometry(L - .4, .1, W - .4), k.concrete(L / 3, W / 3), 0, .05, 0, false)
  if (L / W > 1.5) {
    const r = Math.min(W * .32, 1.6), length = L * .72
    const tank = mesh(g, cylinder(r, length, 28), k.white, 0, r + .45, 0)
    tank.rotation.z = Math.PI / 2
    for (const x of [-length * .32, length * .32]) mesh(g, k.boxGeometry(.3, r + .3, r * 1.5), k.concrete(.3, .3), x, (r + .3) / 2, 0)
    mesh(g, cylinder(.25, .25, 12), k.steel, 0, r * 2 + .55, 0, false)
    return
  }
  const r = Math.min(L, W) * .32, h = Math.min(Math.max(H, 3), 7)
  mesh(g, cylinder(r, h, 32), k.white, 0, h / 2 + .1, 0)
  mesh(g, new THREE.ConeGeometry(r * 1.02, .5, 32), k.white, 0, h + .35, 0)
}

export function buildUnit(u: Unit, k: Kit, water: boolean): Out {
  const group = new THREE.Group(), spinners: THREE.Object3D[] = []
  group.position.set(u.x, 0, u.z)
  group.rotation.y = -u.angle
  group.userData.unitId = u.id
  // Each model is drawn with its long side on x; turn it when the footprint's long side is the second edge.
  const body = new THREE.Group()
  const turned = u.length > u.width
  if (turned) body.rotation.y = -Math.PI / 2
  group.add(body)
  const L = Math.max(u.width, u.length), W = Math.min(u.width, u.length), H = u.height || 3
  switch (u.kind) {
    case 'container': case 'prefab': container(k, body, L, W, H, water, spinners, 'it'); break
    case 'battery': container(k, body, L, W, Math.min(H, 3), water, spinners, 'battery'); break
    case 'hall': hall(k, body, L, W, H, spinners, false); break
    case 'admin': hall(k, body, L, W, H, spinners, true); break
    case 'generator': generator(k, body, L, W, H); break
    case 'transformer': transformer(k, body, L, W, H); break
    case 'chiller': chiller(k, body, L, W, H, spinners); break
    case 'fuel': fuel(k, body, L, W, H); break
    case 'pad': mesh(body, k.boxGeometry(L, .22, W), u.role === 'substation' ? k.gravel(L / 4, W / 4) : k.concrete(L / 6, W / 6), 0, .11, 0, false); break
    case 'road': {
      mesh(body, k.boxGeometry(L, .06, W), k.asphalt(L / 8, W / 8), 0, .03, 0, false)
      for (let x = -L / 2 + 2; x < L / 2 - 2; x += 6) mesh(body, k.boxGeometry(3, .012, .14), k.white, x + 1.5, .066, 0, false)
    }
  }
  return { group, spinners }
}
