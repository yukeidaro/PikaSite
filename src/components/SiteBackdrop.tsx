import { useEffect, useRef } from 'react'

/** An abstract survey field, not geographic data. Pauses when hidden or motion is reduced. */
export function SiteBackdrop({ quiet = false }: { quiet?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current
    const context = node?.getContext('2d', { alpha: true })
    if (!node || !context) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, width = 0, height = 0, previous = 0
    const paint = (time: number) => {
      const t = motion.matches ? 0 : time / 1000
      context.clearRect(0, 0, width, height)
      const rows = 54, columns = 92
      for (let row = 0; row < rows; row++) {
        const depth = row / (rows - 1)
        const perspective = .14 + depth * depth * 1.25
        const baseline = height * (.47 + depth * depth * .68)
        for (let column = 0; column < columns; column++) {
          const u = column / (columns - 1) * 2 - 1
          const wave = Math.sin(u * 5 + depth * 4) * .38 + Math.cos(u * 8 - depth * 3) * .16
          const ridge = Math.pow(Math.abs(u), 1.6) * (.4 + wave)
          const x = width / 2 + u * width * perspective
          const y = baseline - ridge * height * (.14 + depth * .28)
          if (x < 0 || x > width || y > height) continue
          const sweep = Math.pow(Math.max(0, Math.cos(depth * 5 - u * 1.7 - t * .24)), 18)
          const center = 1 - .88 * Math.exp(-(u * u * 7)) * (1 - depth)
          const alpha = (.08 + depth * .17 + sweep * .25) * center
          context.fillStyle = `rgba(100, 116, 139, ${alpha})`
          const radius = .55 + depth * .6 + sweep * .35
          context.beginPath(); context.arc(x, y, radius, 0, Math.PI * 2); context.fill()
        }
      }
      node.dataset.painted = 'true'
    }
    const tick = (time: number) => {
      if (time - previous > 50) { paint(time); previous = time }
      frame = requestAnimationFrame(tick)
    }
    const restart = () => {
      cancelAnimationFrame(frame)
      paint(performance.now())
      if (!motion.matches && !document.hidden && !quiet) frame = requestAnimationFrame(tick)
    }
    const resize = () => {
      const rect = node.getBoundingClientRect(); width = rect.width; height = rect.height
      const scale = Math.min(devicePixelRatio, 2)
      node.width = width * scale; node.height = height * scale
      context.setTransform(scale, 0, 0, scale, 0, 0); restart()
    }
    const observer = new ResizeObserver(resize); observer.observe(node)
    motion.addEventListener('change', restart); document.addEventListener('visibilitychange', restart)
    return () => { cancelAnimationFrame(frame); observer.disconnect(); motion.removeEventListener('change', restart); document.removeEventListener('visibilitychange', restart) }
  }, [quiet])
  return <div className={`site-atmosphere${quiet ? ' quiet' : ''}`} aria-hidden="true"><div className="site-horizon" /><canvas ref={canvas} /></div>
}
