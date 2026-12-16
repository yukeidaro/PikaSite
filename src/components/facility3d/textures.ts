import * as THREE from 'three'

// Surfaces are drawn on canvases at load: no image files to download, and every material stays tileable.
type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void

function paint(w: number, h: number, draw: Draw, color = true) {
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  draw(canvas.getContext('2d')!, w, h)
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  if (color) texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

// A fixed seed keeps the look identical between visits and in screenshots.
function random(seed = 7) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }
}

function speckle(g: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], amount: number, seed: number) {
  const image = g.createImageData(w, h), r = random(seed)
  for (let i = 0; i < w * h; i++) {
    const v = (r() - .5) * amount
    image.data.set([base[0] + v, base[1] + v, base[2] + v, 255], i * 4)
  }
  g.putImageData(image, 0, 0)
}

/** Normal map for corrugated steel: ribs run along v, repeating along u. */
function ribs() {
  return paint(64, 4, (g, w, h) => {
    const image = g.createImageData(w, h)
    for (let x = 0; x < w; x++) {
      // A trapezoid profile: flat crest, slope, flat trough, slope.
      const t = x / w, slope = t < .2 ? 0 : t < .3 ? 1 : t < .7 ? 0 : t < .8 ? -1 : 0
      const nx = slope * .7, nz = Math.sqrt(1 - nx * nx)
      for (let y = 0; y < h; y++) image.data.set([(nx * .5 + .5) * 255, 128, (nz * .5 + .5) * 255, 255], (y * w + x) * 4)
    }
    g.putImageData(image, 0, 0)
  }, false)
}

export function textures(renderer: THREE.WebGLRenderer) {
  const set = {
    ribs: ribs(),
    concrete: paint(256, 256, (g, w, h) => {
      speckle(g, w, h, [178, 175, 168], 26, 3)
      g.strokeStyle = 'rgba(90,88,82,.35)'; g.lineWidth = 2
      g.strokeRect(0, 0, w, h)
    }),
    asphalt: paint(256, 256, (g, w, h) => speckle(g, w, h, [62, 64, 66], 30, 5)),
    gravel: paint(256, 256, (g, w, h) => {
      speckle(g, w, h, [138, 134, 126], 70, 11)
    }),
    // Neutral, so the ground takes its colour from the material (matched to the aerial photo).
    grass: paint(256, 256, (g, w, h) => {
      const image = g.createImageData(w, h), r = random(13)
      for (let i = 0; i < w * h; i++) { const v = 205 + r() * 50; image.data.set([v, v, v, 255], i * 4) }
      g.putImageData(image, 0, 0)
    }),
    // Insulated metal panels with horizontal joints and a few vertical breaks.
    facade: paint(512, 512, (g, w, h) => {
      const r = random(17)
      for (let y = 0; y < h; y += 64) for (let x = 0; x < w; x += 256) {
        const v = 226 + (r() - .5) * 10
        g.fillStyle = `rgb(${v},${v + 2},${v + 3})`; g.fillRect(x, y, 256, 64)
      }
      g.fillStyle = 'rgba(70,80,88,.22)'
      for (let y = 0; y < h; y += 128) g.fillRect(0, y, w, 2)
      g.fillStyle = 'rgba(70,80,88,.45)'
      for (let x = 0; x < w; x += 256) g.fillRect(x, 0, 2, h)
    }),
    // Ventilation louvres: horizontal blades with shadow below each.
    louver: paint(128, 128, (g, w, h) => {
      g.fillStyle = '#5d676e'; g.fillRect(0, 0, w, h)
      for (let y = 0; y < h; y += 8) {
        g.fillStyle = '#c7ced2'; g.fillRect(0, y, w, 4)
        g.fillStyle = '#2d343a'; g.fillRect(0, y + 4, w, 2)
      }
      g.strokeStyle = '#3b4349'; g.lineWidth = 4; g.strokeRect(0, 0, w, h)
    }),
    // Office windows: glass bays between mullions.
    windows: paint(256, 128, (g, w, h) => {
      g.fillStyle = '#e4e7e6'; g.fillRect(0, 0, w, h)
      const sky = g.createLinearGradient(0, 0, 0, h)
      sky.addColorStop(0, '#5f7f98'); sky.addColorStop(1, '#263b4d')
      g.fillStyle = sky
      for (let x = 6; x < w; x += 64) g.fillRect(x, 26, 52, 76)
      g.fillStyle = 'rgba(255,255,255,.18)'
      for (let x = 6; x < w; x += 64) g.fillRect(x + 4, 30, 14, 68)
    }),
    chainlink: paint(64, 64, (g, w, h) => {
      g.clearRect(0, 0, w, h)
      g.strokeStyle = 'rgba(190,198,202,.95)'; g.lineWidth = 2
      g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke()
    }),
    // Fan guard seen from above: rings and spokes on a transparent disc.
    grill: paint(128, 128, (g, w, h) => {
      g.clearRect(0, 0, w, h)
      g.strokeStyle = 'rgba(40,44,48,.95)'; g.lineWidth = 2.5
      for (let r = 12; r < 64; r += 9) { g.beginPath(); g.arc(w / 2, h / 2, r, 0, Math.PI * 2); g.stroke() }
      for (let a = 0; a < 8; a++) { g.beginPath(); g.moveTo(w / 2, h / 2); g.lineTo(w / 2 + Math.cos(a * Math.PI / 4) * 62, h / 2 + Math.sin(a * Math.PI / 4) * 62); g.stroke() }
    }),
    // Finned heat-exchanger coil.
    coil: paint(128, 64, (g, w, h) => {
      g.fillStyle = '#3d4c55'; g.fillRect(0, 0, w, h)
      g.fillStyle = '#8a9aa3'
      for (let x = 0; x < w; x += 3) g.fillRect(x, 0, 1, h)
      g.fillStyle = 'rgba(184,115,51,.8)'
      for (let y = 6; y < h; y += 12) g.fillRect(0, y, w, 2)
    }),
  }
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  for (const texture of Object.values(set)) texture.anisotropy = anisotropy
  return set
}

export type Textures = ReturnType<typeof textures>

/** A copy of a shared texture with its own repeat, so one surface can tile at its real size. */
export function tiled(texture: THREE.Texture, u: number, v: number) {
  const copy = texture.clone()
  copy.repeat.set(Math.max(u, .01), Math.max(v, .01))
  copy.needsUpdate = true
  return copy
}
