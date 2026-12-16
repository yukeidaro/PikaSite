import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { fetchTile } from '../data'
import { productFor } from '../engine/catalog'
import { text, type Assumptions, type Evaluation, type Lang, type Site } from '../types'
import { coolingFor } from './campusModel'
import { cad } from './plant'
import { buildUnit, kit } from './facility3d/models'
import { extent, frameFor, pickable, tilesFor, toLocal, toLonLat, unitNames, unitsFor, type Unit } from './facility3d/scene'
import { textures } from './facility3d/textures'
import './facility3d/facility.css'

type Props = { site: Site; result: Evaluation; assumptions: Assumptions; lang: Lang; selected?: string; onSelect: (id: string | null) => void }
type View = 'overview' | 'eye' | 'unit'
type Stage = { camera: THREE.PerspectiveCamera; controls: OrbitControls; groups: Map<string, THREE.Group>; highlight: THREE.Box3Helper; marker: THREE.Mesh; move: (to: THREE.Vector3, target: THREE.Vector3) => void }

// From the south-east, about 25° down, close enough that the layout fills the frame with the horizon above it.
const overview = (box: ReturnType<typeof extent>) => {
  const distance = Math.max(40, box.size * .5 / Math.tan(THREE.MathUtils.degToRad(21)) * 1.05)
  return new THREE.Vector3(.5, .4, .77).normalize().multiplyScalar(distance).add(new THREE.Vector3(box.cx, 0, box.cz))
}

const SIDES = [text('南側', 'south side'), text('西側', 'west side'), text('北側', 'north side'), text('東側', 'east side')]

export function FacilityView({ site, result, assumptions: a, lang, selected, onSelect }: Props) {
  const t = (ja: string, en: string) => text(ja, en)[lang]
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [ground, setGround] = useState<'photo' | 'plain'>('plain')
  const [view, setView] = useState<View>('overview')
  const [side, setSide] = useState(0)
  const frame = useMemo(() => frameFor(site), [site])
  const units = useMemo(() => unitsFor(result, a, frame), [result, a, frame])
  const names = useMemo(() => unitNames(units, lang), [units, lang])
  const picked = units.find(u => u.id === selected && pickable(u))
  const water = (a.coolingPlant?.model ?? coolingFor(a)) === 'water'
  const select = useRef(onSelect)
  useEffect(() => { select.current = onSelect })

  useEffect(() => {
    const element = host.current
    if (!element) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) }
    catch { setStatus('failed'); return }
    const small = element.clientWidth < 700
    renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2))
    renderer.setSize(element.clientWidth, element.clientHeight)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = .82
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    element.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const box = extent(units, 12)
    const far = Math.max(1600, box.size * 8)
    const camera = new THREE.PerspectiveCamera(42, element.clientWidth / element.clientHeight, .3, far * 2)

    // Afternoon sky from the south-west; it also lights metal and glass through an environment map.
    const sky = new Sky()
    sky.scale.setScalar(far * 1.6)
    const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 36), THREE.MathUtils.degToRad(215))
    Object.assign(sky.material.uniforms.turbidity, { value: 3.2 })
    Object.assign(sky.material.uniforms.rayleigh, { value: 1.4 })
    Object.assign(sky.material.uniforms.mieCoefficient, { value: .004 })
    Object.assign(sky.material.uniforms.mieDirectionalG, { value: .82 })
    sky.material.uniforms.sunPosition.value.copy(sun)
    const pmrem = new THREE.PMREMGenerator(renderer)
    const skyScene = new THREE.Scene()
    const skyCopy = new Sky(); skyCopy.scale.setScalar(1000); skyCopy.material.uniforms = sky.material.uniforms
    skyScene.add(skyCopy)
    const environment = pmrem.fromScene(skyScene).texture
    scene.environment = environment
    scene.add(sky)
    scene.fog = new THREE.Fog('#c9d6df', far * .35, far * .95)

    const sunlight = new THREE.DirectionalLight('#fff4e3', 2.6)
    sunlight.position.copy(sun).multiplyScalar(box.size * 1.4).add(new THREE.Vector3(box.cx, 0, box.cz))
    sunlight.target.position.set(box.cx, 0, box.cz)
    sunlight.castShadow = true
    const half = box.size * .62
    Object.assign(sunlight.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: box.size * 4 })
    sunlight.shadow.mapSize.set(small ? 2048 : 4096, small ? 2048 : 4096)
    sunlight.shadow.bias = -.0004
    sunlight.shadow.normalBias = .04
    scene.add(sunlight, sunlight.target, new THREE.HemisphereLight('#dbe9f4', '#6b6a55', .55))

    const tex = textures(renderer)
    const k = kit(tex)

    // Ground: grass to the horizon, with the aerial photo over the surroundings once it loads.
    const grassMap = tex.grass.clone(); grassMap.repeat.set(far / 6, far / 6); grassMap.needsUpdate = true
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(far * 2, far * 2), new THREE.MeshStandardMaterial({ map: grassMap, color: '#6b7f55', roughness: 1 }))
    grass.rotation.x = -Math.PI / 2; grass.position.y = -.05; grass.receiveShadow = true
    scene.add(grass)
    const controller = new AbortController()
    // The data layer itself refuses live tiles while external services are off.
    void aerial(controller.signal).catch(() => undefined)
    async function aerial(signal: AbortSignal) {
      const ring = site.polygon.geometry.coordinates[0].map(p => toLocal(frame, p))
      const margin = Math.max(90, box.size * .6)
      const xs = [...ring.map(p => p[0]), box.minX, box.maxX], zs = [...ring.map(p => p[1]), box.minZ, box.maxZ]
      const [west, north] = toLonLat(frame, Math.min(...xs) - margin, Math.min(...zs) - margin)
      const [east, south] = toLonLat(frame, Math.max(...xs) + margin, Math.max(...zs) + margin)
      let z = 18, tiles = tilesFor(west, south, east, north, z)
      while ((tiles.x1 - tiles.x0 + 1) * (tiles.y1 - tiles.y0 + 1) > 64 && z > 14) tiles = tilesFor(west, south, east, north, --z)
      const columns = tiles.x1 - tiles.x0 + 1, rows = tiles.y1 - tiles.y0 + 1
      const canvas = document.createElement('canvas')
      canvas.width = columns * 256; canvas.height = rows * 256
      const g = canvas.getContext('2d')!
      let drawn = 0
      await Promise.all(Array.from({ length: columns * rows }, async (_, i) => {
        const x = tiles.x0 + i % columns, y = tiles.y0 + Math.floor(i / columns)
        const tile = await fetchTile('seamlessphoto', z, x, y, signal, true)
        if (!tile.buffer || signal.aborted) return
        const bitmap = await createImageBitmap(new Blob([tile.buffer]))
        g.drawImage(bitmap, (x - tiles.x0) * 256, (y - tiles.y0) * 256)
        drawn++
      }))
      if (signal.aborted || !drawn) return
      // Grass beyond the photo takes the photo's average colour, and the photo's edge fades into it.
      const sample = document.createElement('canvas'); sample.width = sample.height = 1
      const sg = sample.getContext('2d')!
      sg.drawImage(canvas, 0, 0, 1, 1)
      const [r, gr, b] = sg.getImageData(0, 0, 1, 1).data
      ;(grass.material as THREE.MeshStandardMaterial).color.setRGB(r / 255, gr / 255, b / 255, THREE.SRGBColorSpace)
      const fade = Math.min(canvas.width, canvas.height) * .16
      g.globalCompositeOperation = 'destination-in'
      for (const [x0, y0, x1, y1] of [[0, 0, fade, 0], [canvas.width, 0, canvas.width - fade, 0], [0, 0, 0, fade], [0, canvas.height, 0, canvas.height - fade]]) {
        const edge = g.createLinearGradient(x0, y0, x1, y1)
        edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,1)')
        g.fillStyle = edge; g.fillRect(0, 0, canvas.width, canvas.height)
      }
      const map = new THREE.CanvasTexture(canvas)
      map.colorSpace = THREE.SRGBColorSpace
      map.anisotropy = renderer.capabilities.getMaxAnisotropy()
      const [x0, z0] = toLocal(frame, [tiles.west, tiles.north]), [x1, z1] = toLocal(frame, [tiles.east, tiles.south])
      const photo = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), new THREE.MeshStandardMaterial({ map, roughness: 1, transparent: true, depthWrite: false }))
      photo.rotation.x = -Math.PI / 2
      photo.position.set((x0 + x1) / 2, -.02, (z0 + z1) / 2)
      photo.receiveShadow = true
      scene.add(photo)
      setGround('photo')
    }

    // Site boundary fence: posts, rails and chain-link panels.
    const ring = site.polygon.geometry.coordinates[0].map(p => toLocal(frame, p))
    const posts: THREE.Vector3[] = []
    const link = tex.chainlink
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, z0] = ring[i], [x1, z1] = ring[i + 1], length = Math.hypot(x1 - x0, z1 - z0)
      if (length < .5) continue
      for (let d = 0; d < length; d += 3) posts.push(new THREE.Vector3(x0 + (x1 - x0) * d / length, 1, z0 + (z1 - z0) * d / length))
      const panelMap = link.clone(); panelMap.repeat.set(length / .12, 1.8 / .12); panelMap.needsUpdate = true
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(length, 1.8), new THREE.MeshStandardMaterial({ map: panelMap, transparent: true, alphaTest: .3, side: THREE.DoubleSide, metalness: .6, roughness: .45 }))
      panel.position.set((x0 + x1) / 2, .95, (z0 + z1) / 2)
      panel.rotation.y = -Math.atan2(z1 - z0, x1 - x0)
      scene.add(panel)
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, length, 6), k.steel)
      rail.position.set((x0 + x1) / 2, 1.85, (z0 + z1) / 2)
      rail.rotation.set(0, -Math.atan2(z1 - z0, x1 - x0), Math.PI / 2)
      scene.add(rail)
    }
    const postMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(.04, .04, 2, 8), k.steel, posts.length)
    posts.forEach((p, i) => postMesh.setMatrixAt(i, new THREE.Matrix4().setPosition(p)))
    postMesh.castShadow = true
    scene.add(postMesh)

    // Equipment and buildings.
    const groups = new Map<string, THREE.Group>()
    const spinners: THREE.Object3D[] = []
    for (const u of units) {
      const built = buildUnit(u, k, water)
      groups.set(u.id, built.group)
      spinners.push(...built.spinners)
      scene.add(built.group)
    }
    // People for scale beside the first building.
    const anchor = units.find(u => u.kind === 'hall' || u.kind === 'container' || u.kind === 'prefab' || u.kind === 'admin')
    if (anchor) {
      const person = new THREE.Group()
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(.22, .95, 4, 10), new THREE.MeshStandardMaterial({ color: '#1f4e79', roughness: .8 }))
      body.position.y = .7
      const head = new THREE.Mesh(new THREE.SphereGeometry(.13, 14, 10), new THREE.MeshStandardMaterial({ color: '#e0b48e', roughness: .7 }))
      head.position.y = 1.58
      const hat = new THREE.Mesh(new THREE.SphereGeometry(.15, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: .4 }))
      hat.position.y = 1.62
      person.add(body, head, hat)
      person.traverse(o => { o.castShadow = true })
      const reach = Math.max(anchor.width, anchor.length) / 2 + 2
      const across = new THREE.Vector3(Math.cos(anchor.angle), 0, Math.sin(anchor.angle))
      if (anchor.length > anchor.width) across.set(-Math.sin(anchor.angle), 0, Math.cos(anchor.angle))
      for (const [i, offset] of [[0, 0], [1, 1.1], [2, -2.4]] as const) {
        const copy = person.clone()
        copy.position.set(anchor.x + across.x * (reach + i * .6), 0, anchor.z + across.z * (reach + i * .6) + offset)
        copy.rotation.y = i * 1.3
        scene.add(copy)
      }
    }

    const highlight = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color('#14b8a6'))
    highlight.visible = false
    scene.add(highlight)
    // A glowing pad on the ground marks the chosen equipment from any angle.
    const marker = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#2dd4bf', transparent: true, opacity: .45, depthWrite: false }))
    marker.rotation.x = -Math.PI / 2
    marker.visible = false
    const markerHolder = new THREE.Group()
    markerHolder.add(marker)
    scene.add(markerHolder)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = .08
    controls.maxPolarAngle = Math.PI * .495
    controls.minDistance = 2
    controls.maxDistance = Math.max(250, box.size * 3)
    const focus = extent(units.filter(pickable), 0)
    camera.position.copy(overview(focus))
    controls.target.set(focus.cx, 4, focus.cz)

    let flight: { from: THREE.Vector3; to: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number } | null = null
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const move = (to: THREE.Vector3, target: THREE.Vector3) => {
      if (reduced) { camera.position.copy(to); controls.target.copy(target); return }
      flight = { from: camera.position.clone(), to, fromTarget: controls.target.clone(), toTarget: target, start: performance.now() }
    }
    stage.current = { camera, controls, groups, highlight, marker, move }

    // Click picks a piece of equipment; a drag to orbit does not.
    const ray = new THREE.Raycaster(), pointer = new THREE.Vector2()
    let down: [number, number] | null = null
    const onDown = (event: PointerEvent) => { down = [event.clientX, event.clientY] }
    const onUp = (event: PointerEvent) => {
      if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1)
      ray.setFromCamera(pointer, camera)
      for (const hit of ray.intersectObjects([...groups.values()], true)) {
        let node: THREE.Object3D | null = hit.object
        while (node && !node.userData.unitId) node = node.parent
        const unit = node && units.find(u => u.id === node!.userData.unitId)
        if (unit && pickable(unit)) { select.current(unit.id); return }
      }
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

    const resize = () => {
      if (!element.clientWidth || !element.clientHeight) return
      camera.aspect = element.clientWidth / element.clientHeight
      camera.updateProjectionMatrix()
      renderer.setSize(element.clientWidth, element.clientHeight)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)

    let last = performance.now()
    renderer.setAnimationLoop(now => {
      const dt = Math.min(.05, (now - last) / 1000); last = now
      if (!reduced) for (const s of spinners) s.rotation.y += dt * 9
      if (flight) {
        const p = Math.min(1, (now - flight.start) / 950), e = p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2
        camera.position.lerpVectors(flight.from, flight.to, e)
        controls.target.lerpVectors(flight.fromTarget, flight.toTarget, e)
        if (p >= 1) flight = null
      }
      controls.update()
      renderer.render(scene, camera)
    })
    renderer.domElement.dataset.ready = 'true'
    setStatus('ready')

    return () => {
      controller.abort()
      observer.disconnect()
      renderer.setAnimationLoop(null)
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      controls.dispose()
      scene.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) {
          object.geometry.dispose()
          for (const material of [object.material].flat()) {
            for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose()
            material.dispose()
          }
        }
      })
      environment.dispose(); pmrem.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      stage.current = null
    }
  }, [site, frame, units, water])

  // Views: the whole layout, a person's eye at the fence, or the chosen piece of equipment.
  useEffect(() => {
    const s = stage.current
    if (!s || status !== 'ready') return
    // Frame the equipment, not the access road that can run far out to the parcel edge.
    const box = extent(units.filter(pickable), 0)
    const group = picked && s.groups.get(picked.id)
    s.highlight.visible = !!group
    if (group) s.highlight.box.setFromObject(group).expandByScalar(.4)
    s.marker.visible = !!picked
    if (picked) {
      s.marker.parent!.position.set(picked.x, .26, picked.z)
      s.marker.parent!.rotation.y = -picked.angle
      s.marker.scale.set(picked.width + 2, picked.length + 2, 1)
    }
    if (view === 'unit' && picked) {
      const size = Math.max(picked.width, picked.length, picked.height || 3)
      const distance = size * 1.9 + 5
      const target = new THREE.Vector3(picked.x, (picked.height || 3) * .45, picked.z)
      const current = Math.atan2(s.camera.position.z - picked.z, s.camera.position.x - picked.x)
      const at = (heading: number) => new THREE.Vector3(picked.x + Math.cos(heading) * distance, Math.max(4, size * .9), picked.z + Math.sin(heading) * distance)
      // Take the nearest angle from which nothing else stands between the camera and the chosen equipment.
      const others = [...s.groups].filter(([id]) => id !== picked.id).map(([, g]) => g)
      const ray = new THREE.Raycaster()
      // Score each angle by how many sight lines across the frame (centre, left, right, above) hit other buildings,
      // so a wall beside the equipment counts as well as one in front of it. Take the least blocked, nearest angle.
      const foot = new THREE.Vector3(picked.x, .4, picked.z)
      const blocked = (heading: number) => {
        const eye = at(heading), side = new THREE.Vector3(-Math.sin(heading), 0, Math.cos(heading))
        let hits = 0
        for (const [dx, dy] of [[0, 0], [-.3, 0], [.3, 0], [0, .25], [-.3, .25], [.3, .25]]) {
          const from = eye.clone().addScaledVector(side, dx * distance).add(new THREE.Vector3(0, dy * distance, 0))
          for (const point of [target, foot]) {
            const direction = from.clone().sub(point)
            ray.set(point, direction.clone().normalize())
            ray.far = direction.length()
            if (ray.intersectObjects(others, true).length) hits++
          }
        }
        return hits
      }
      const headings = [0, 1, -1, 2, -2, 3, -3, 4, 5, -5, 6, -6, 7, -7, 8].map(k => current + k * Math.PI / 8)
      const scores = headings.map(blocked)
      const best = headings[scores.indexOf(Math.min(...scores))]
      s.move(at(best), target)
    } else if (view === 'eye') {
      // Stand 1.6 m tall some way out from one side, looking across the whole layout.
      const heading = [Math.PI / 2, Math.PI, -Math.PI / 2, 0][side]
      const reach = units.filter(pickable).reduce((r, u) => Math.max(r, (u.x - box.cx) * Math.cos(heading) + (u.z - box.cz) * Math.sin(heading) + Math.hypot(u.width, u.length) / 2), 0)
      const back = reach + Math.max(30, box.size * .3)
      const at = new THREE.Vector3(box.cx + Math.cos(heading) * back, 1.6, box.cz + Math.sin(heading) * back)
      s.move(at, new THREE.Vector3(box.cx, 6, box.cz))
    } else {
      s.move(overview(box), new THREE.Vector3(box.cx, 4, box.cz))
    }
  }, [view, side, picked, units, status])

  useEffect(() => { if (selected && picked) setView('unit') }, [selected, picked])

  const spec = a.facilityType === 'container' ? a.modules.find(m => m.id === a.moduleId) : undefined
  const product = productFor(spec)
  const plantModel = a.coolingPlant?.model
  const detail = (u: Unit) => {
    const size = [Math.max(u.width, u.length), Math.min(u.width, u.length), u.height || 0].map(v => v.toFixed(1)).join(' × ') + ' m'
    const lines = [size]
    if ((u.kind === 'container' || u.kind === 'prefab') && spec) lines.push([spec.manufacturer || t('メーカー未選定', 'Unspecified maker'), spec.model || spec.name[lang], spec.itKw + ' kW'].join(' · ') + (product ? t('（カタログ寸法）', ' (catalog dimensions)') : ''))
    if (u.kind === 'hall') {
      // Campus halls share the campus IT capacity; a hall with its own figure shows that instead.
      const halls = units.filter(x => x.kind === 'hall').length
      lines.push(u.itKw ? 'IT ' + +(u.itKw / 1000).toFixed(2) + ' MW' : 'IT ≈ ' + +(result.fit.itMw / Math.max(1, halls)).toFixed(2) + ' MW' + t('（均等割り）', ' (even share)'))
    }
    if (u.kind === 'chiller') lines.push(plantModel && plantModel in cad ? 'Carrier ' + plantModel + t('（メーカー寸法）', ' (maker dimensions)') : water ? t('水冷（概念）', 'Water cooled (concept)') : t('空冷（概念）', 'Air cooled (concept)'))
    if (u.kind === 'generator') lines.push(t('配置区画の中に発電機と点検スペース', 'Generator and service space inside its envelope'))
    if (u.kind === 'transformer') lines.push(t('油入変圧器の概念形状', 'Concept of an oil-filled transformer'))
    return lines
  }
  const choices = units.filter(pickable)

  return <div className="facility-view">
    <div className="facility-canvas" ref={host} data-testid="facility-canvas">
      {status === 'loading' && <p className="facility-status">{t('3Dを準備中…', 'Preparing 3D…')}</p>}
      {status === 'failed' && <p className="facility-status">{t('この端末では3D表示を開けませんでした（WebGL非対応）。', 'This device could not open the 3D view (WebGL unavailable).')}</p>}
    </div>
    <div className="facility-toolbar" role="toolbar" aria-label={t('視点', 'Viewpoint')}>
      <button aria-pressed={view === 'overview'} onClick={() => { setView('overview'); onSelect(null) }}>{t('全体', 'Overview')}</button>
      <button aria-pressed={view === 'eye'} data-testid="facility-eye" onClick={() => { if (view === 'eye') setSide((side + 1) % 4); setView('eye') }}>
        {t('人の目線', 'Eye level')}{view === 'eye' && ' · ' + SIDES[side][lang]}
      </button>
      <select aria-label={t('設備を選ぶ', 'Choose equipment')} value={picked?.id ?? ''} onChange={event => { const id = event.target.value; onSelect(id || null); setView(id ? 'unit' : 'overview') }}>
        <option value="">{t('設備を選ぶ', 'Choose equipment')}</option>
        {choices.map(u => <option key={u.id} value={u.id}>{names.get(u.id)}</option>)}
      </select>
    </div>
    {picked && <section className="facility-card" data-testid="facility-card" aria-live="polite">
      <strong>{names.get(picked.id)}</strong>
      {detail(picked).map(line => <span key={line}>{line}</span>)}
    </section>}
    <p className="facility-note">
      {t('ドラッグで回転・ホイールで拡大・クリックで設備を選択。形と細部は概念表現で、寸法は配置計画（メーカー寸法がある設備はその値）です。',
        'Drag to orbit, scroll to zoom, click equipment to select. Shapes are concept models; sizes follow the layout, or the maker\'s dimensions where known.')}
      {ground === 'photo' && <> · <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer">{t('地理院タイル（シームレス空中写真）', 'GSI tiles (seamless aerial photo)')}</a></>}
    </p>
  </div>
}

export default FacilityView
