import { useEffect, useRef, useState } from 'react'

const BARS = 14

/** Live bars driven by the real audio analysis; falls back to a gentle CSS idle animation. */
export function Equalizer({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const lastFrame = useRef(0)
  const [live, setLive] = useState(false)

  useEffect(() => {
    const off = window.sounaura.onLevels((frame) => {
      lastFrame.current = performance.now()
      const el = ref.current
      if (!el) return
      for (let i = 0; i < BARS; i++) {
        el.style.setProperty(`--b${i}`, String(Math.min(1, frame.bands[Math.min(15, i + 1)] * 1.15)))
      }
    })
    const timer = window.setInterval(() => setLive(performance.now() - lastFrame.current < 600), 400)
    return () => { off(); window.clearInterval(timer) }
  }, [])

  return (
    <div ref={ref} className={`eq ${playing ? (live ? 'live' : 'idle') : 'off'}`} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => <i key={i} style={{ animationDelay: `${(i % 7) * 0.09}s` }} />)}
    </div>
  )
}
