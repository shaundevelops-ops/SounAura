import { useEffect, useRef } from 'react'
import type { AuraMode, Palette } from '../shared/types'
import { createPreviewAudio } from '../overlay/audio'
import { createRenderer } from '../overlay/renderers'
import { shiftHue } from '../shared/color'

/** A live miniature of the real aura – what you see is what your screen will do. */
export function ModePreview({ mode, palette, intensity, thickness, hueCycle }: {
  mode: AuraMode
  palette: Palette
  intensity: number
  thickness: number
  hueCycle: boolean
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const props = useRef({ palette, intensity, thickness, hueCycle })
  props.current = { palette, intensity, thickness, hueCycle }

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const renderer = createRenderer(mode)
    const audio = createPreviewAudio()
    let raf = 0
    let last = 0
    const t0 = performance.now()

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (now - last < 33) return // ~30 fps is plenty for a thumbnail
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const p = props.current
      const t = (now - t0) / 1000
      const hue = p.hueCycle ? (t * 9) % 360 : 0
      renderer.draw(ctx, canvas.width, canvas.height, {
        audio: audio(), t, dt,
        colors: [shiftHue(p.palette.primary, hue), shiftHue(p.palette.secondary, hue), shiftHue(p.palette.accent, hue)],
        intensity: p.intensity, thickness: p.thickness, fade: 1,
      })
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [mode])

  return <canvas ref={ref} width={240} height={150} className="preview-canvas" aria-hidden="true" />
}
