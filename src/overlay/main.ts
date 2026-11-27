import {
  DEFAULT_PALETTE,
  DEFAULT_SETTINGS,
  clamp,
  type AuraMode,
  type Palette,
  type Settings,
} from '../shared/types'

import { shiftHue } from '../shared/color'
import { AudioEngine } from './audio'
import { createRenderer, type AuraRenderer } from './renderers'

const canvas = document.getElementById('aura') as HTMLCanvasElement
const ctx = canvas.getContext('2d', { alpha: true })!
const api = window.sounauraOverlay

let settings: Settings = DEFAULT_SETTINGS
let palette: Palette = DEFAULT_PALETTE

let playing = false
let isPrimary = false

let fade = 0
let lastTs = performance.now()
const startTs = lastTs

let pausedSince = 0
let lastSend = 0
let cleared = true

let rafId = 0
let timeoutId: number | undefined
let loopRunning = false

const engine = new AudioEngine()
const renderers = new Map<AuraMode, AuraRenderer>()

const getRenderer = (mode: AuraMode): AuraRenderer => {
  let renderer = renderers.get(mode)

  if (!renderer) {
    renderer = createRenderer(mode)
    renderers.set(mode, renderer)
  }

  return renderer
}

/* -------------------------------------------------------------------------- */
/* Canvas                                                                     */
/* -------------------------------------------------------------------------- */

function clearCanvas() {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  cleared = true
}

function resize() {
  const longSide = Math.max(window.innerWidth, window.innerHeight)
  const scale = longSide > 2400 ? 0.33 : 0.5

  canvas.width = Math.max(
    16,
    Math.round(window.innerWidth * scale),
  )

  canvas.height = Math.max(
    16,
    Math.round(window.innerHeight * scale),
  )

  cleared = false
}

window.addEventListener('resize', resize)
resize()

/* -------------------------------------------------------------------------- */
/* Animation lifecycle                                                       */
/* -------------------------------------------------------------------------- */

function cancelScheduledFrame() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }

  if (timeoutId !== undefined) {
    window.clearTimeout(timeoutId)
    timeoutId = undefined
  }
}

function stopLoop() {
  loopRunning = false
  cancelScheduledFrame()
}

function startLoop() {
  if (loopRunning || !settings.effectsEnabled) return

  loopRunning = true
  lastTs = performance.now()

  rafId = requestAnimationFrame(tick)
}

function schedule(delay = 0) {
  if (!loopRunning || !settings.effectsEnabled) return

  if (delay > 0) {
    timeoutId = window.setTimeout(() => {
      timeoutId = undefined

      if (loopRunning && settings.effectsEnabled) {
        rafId = requestAnimationFrame(tick)
      }
    }, delay)

    return
  }

  rafId = requestAnimationFrame(tick)
}

/* -------------------------------------------------------------------------- */
/* Audio levels                                                               */
/* -------------------------------------------------------------------------- */

function sendAudioLevels(
  now: number,
  bands: Float32Array | number[],
  energy: number,
  beat: number,
) {
  if (!isPrimary || now - lastSend <= 50) return

  lastSend = now

  const reducedBands: number[] = []

  for (let i = 0; i < 16; i++) {
    let sum = 0

    for (let j = 0; j < 4; j++) {
      sum += bands[i * 4 + j]
    }

    reducedBands.push(
      Math.round((sum / 4) * 100) / 100,
    )
  }

  api.sendLevels({
    bands: reducedBands,
    energy,
    beat,
    source: engine.source,
  })
}

/* -------------------------------------------------------------------------- */
/* Main rendering loop                                                        */
/* -------------------------------------------------------------------------- */

function tick(now: number) {
  rafId = 0

  if (!loopRunning || !settings.effectsEnabled) return

  const dt = Math.min(
    0.1,
    Math.max(0, (now - lastTs) / 1000),
  )

  lastTs = now

  /* Audio capture lifecycle */

  if (playing) {
    pausedSince = 0

    void engine.start(() => api.getSystemAudioSource())
  } else {
    if (!pausedSince) {
      pausedSince = now
    }

    if (now - pausedSince > 1800 && engine.isCapturing) {
      engine.stop()
    }
  }

  /* Fade behaviour */

  const target = playing
    ? 1
    : settings.autoHideWhenPaused
      ? 0
      : 0.3

  fade += (target - fade) * Math.min(1, dt * 2.4)

  /* Audio analysis */

  const frame = engine.update(playing)

  /* Completely faded out */

  if (fade < 0.01 && !playing) {
    if (!cleared) {
      clearCanvas()
    }

    schedule(250)
    return
  }

  cleared = false

  /* Colour animation */

  const t = (now - startTs) / 1000

  const hue = settings.hueCycle
    ? (t * 9) % 360
    : 0

  const colors: [string, string, string] = [
    shiftHue(palette.primary, hue),
    shiftHue(palette.secondary, hue),
    shiftHue(palette.accent, hue),
  ]

  /* Render selected mode */

  const renderer = getRenderer(settings.mode)

  renderer.draw(
    ctx,
    canvas.width,
    canvas.height,
    {
      audio: frame,
      t,
      dt,
      colors,
      intensity: clamp(settings.intensity, 0.2, 1.6),
      thickness: clamp(settings.thickness, 0.5, 1.6),
      fade,
    },
  )

  /* Relay audio information to the main island */

  sendAudioLevels(
    now,
    frame.bands,
    frame.energy,
    frame.beat,
  )

  /* Frame pacing */

  if (settings.mode === 'ambient') {
    schedule(16)
  } else {
    schedule()
  }
}

/* -------------------------------------------------------------------------- */
/* Initialisation                                                             */
/* -------------------------------------------------------------------------- */

void api.getInit()
  .then((init) => {
    settings = init.settings ?? DEFAULT_SETTINGS
    palette = init.palette ?? DEFAULT_PALETTE

    playing = !!init.playing
    isPrimary = !!init.isPrimary

    console.info('[SOUNAURA] Screen aura overlay ready', {
      mode: settings.mode,
      enabled: settings.effectsEnabled,
      playing,
    })
  })
  .catch((error) => {
    console.error(
      '[SOUNAURA] Overlay initialisation failed:',
      error,
    )
  })
  .finally(() => {
    if (settings.effectsEnabled) {
      startLoop()
    }
  })

/* -------------------------------------------------------------------------- */
/* IPC subscriptions                                                          */
/* -------------------------------------------------------------------------- */

api.onSettings((nextSettings) => {
  settings = nextSettings

  if (!settings.effectsEnabled) {
    stopLoop()
    engine.stop()

    fade = 0
    pausedSince = 0

    if (!cleared) {
      clearCanvas()
    }

    return
  }

  startLoop()
})

api.onPalette((nextPalette) => {
  palette = nextPalette
})

api.onPlaying((nextPlaying) => {
  playing = nextPlaying

  if (playing) {
    pausedSince = 0
  }
})