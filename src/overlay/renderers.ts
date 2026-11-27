import type { AuraMode } from '../shared/types'
import { hexToRgb, rgba } from '../shared/color'
import type { AudioFrame } from './audio'

export interface RenderFrame {
  audio: AudioFrame
  t: number
  dt: number
  colors: [string, string, string]
  intensity: number
  thickness: number
  fade: number
}

export interface AuraRenderer {
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, f: RenderFrame): void
}

type Side = 't' | 'b' | 'l' | 'r'

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const unit = (h: number) => h / 1080

function band(audio: AudioFrame, index: number): number {
  return clamp01(audio.bands[Math.max(0, Math.min(63, index))] ?? 0)
}

function begin(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  f: RenderFrame,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = clamp01(f.fade)
}

function edgeGlow(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  side: Side,
  depth: number,
  color: string,
  alpha: number,
) {
  if (alpha <= 0.002 || depth <= 1) return

  depth = Math.min(depth, Math.max(w, h) * 0.65)

  let gradient: CanvasGradient
  let x = 0
  let y = 0
  let rw = w
  let rh = h

  if (side === 'b') {
    gradient = ctx.createLinearGradient(0, h, 0, h - depth)
    y = h - depth
    rh = depth
  } else if (side === 't') {
    gradient = ctx.createLinearGradient(0, 0, 0, depth)
    rh = depth
  } else if (side === 'l') {
    gradient = ctx.createLinearGradient(0, 0, depth, 0)
    rw = depth
  } else {
    gradient = ctx.createLinearGradient(w, 0, w - depth, 0)
    x = w - depth
    rw = depth
  }

  gradient.addColorStop(0, rgba(color, alpha))
  gradient.addColorStop(0.18, rgba(color, alpha * 0.62))
  gradient.addColorStop(0.4, rgba(color, alpha * 0.28))
  gradient.addColorStop(0.7, rgba(color, alpha * 0.07))
  gradient.addColorStop(1, rgba(color, 0))

  ctx.fillStyle = gradient
  ctx.fillRect(x, y, rw, rh)
}

function blob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
) {
  if (alpha <= 0.002 || radius <= 1) return

  radius = Math.min(radius, 1800)

  const gradient = ctx.createRadialGradient(
    x, y, 0,
    x, y, radius,
  )

  gradient.addColorStop(0, rgba(color, alpha))
  gradient.addColorStop(0.35, rgba(color, alpha * 0.45))
  gradient.addColorStop(0.7, rgba(color, alpha * 0.1))
  gradient.addColorStop(1, rgba(color, 0))

  ctx.fillStyle = gradient
  ctx.fillRect(
    x - radius,
    y - radius,
    radius * 2,
    radius * 2,
  )
}

/* -------------------------------------------------------------------------- */
/* Colour interpolation                                                      */
/* -------------------------------------------------------------------------- */

const rgbCache = new Map<string, [number, number, number]>()

function mix(colors: string[], position: number): string {
  position = Math.max(0, Math.min(0.9999, position))

  const scaled = position * (colors.length - 1)
  const index = Math.floor(scaled)
  const amount = scaled - index

  const get = (color: string) => {
    let value = rgbCache.get(color)

    if (!value) {
      value = hexToRgb(color)

      if (rgbCache.size > 100) {
        rgbCache.clear()
      }

      rgbCache.set(color, value)
    }

    return value
  }

  const a = get(colors[index])
  const b = get(colors[index + 1])

  return `rgb(
    ${Math.round(a[0] + (b[0] - a[0]) * amount)},
    ${Math.round(a[1] + (b[1] - a[1]) * amount)},
    ${Math.round(a[2] + (b[2] - a[2]) * amount)}
  )`.replace(/\s+/g, '')
}

function perimeterPoint(
  w: number,
  h: number,
  position: number,
): [number, number] {
  const perimeter = 2 * (w + h)

  let distance = ((position % 1) + 1) % 1 * perimeter

  if (distance < w) return [distance, 0]

  distance -= w

  if (distance < h) return [w, distance]

  distance -= h

  if (distance < w) return [w - distance, h]

  distance -= w

  return [0, h - distance]
}

/* -------------------------------------------------------------------------- */
/* AURA                                                                       */
/* -------------------------------------------------------------------------- */

function createAura(): AuraRenderer {
  let phase = 0

  const BLOBS = 8

  return {
    draw(ctx, w, h, f) {
      begin(ctx, w, h, f)

      const u = unit(h)
      const a = f.audio
      const I = f.intensity
      const T = f.thickness

      phase += f.dt * (0.018 + a.energy * 0.05)

      const depth =
        (110 + a.energy * 150 + a.beat * 70 + a.drop * 90) *
        u * T

      const base =
        (0.16 + a.energy * 0.34 + a.beat * 0.22 + a.drop * 0.16) *
        I

      edgeGlow(
        ctx, w, h, 'b',
        depth * (1 + a.bass * 0.5),
        f.colors[1],
        base * (0.9 + a.bass * 0.8),
      )

      edgeGlow(
        ctx, w, h, 't',
        depth * (0.9 + a.treble * 0.8),
        f.colors[0],
        base * (0.8 + a.treble * 0.9),
      )

      edgeGlow(
        ctx, w, h, 'l',
        depth * 0.85,
        f.colors[2],
        base * (0.8 + a.mids * 0.8),
      )

      edgeGlow(
        ctx, w, h, 'r',
        depth * 0.85,
        f.colors[0],
        base * (0.8 + a.mids * 0.8),
      )

      for (let i = 0; i < BLOBS; i++) {
        const direction = i % 2 ? -1 : 1

        const [x, y] = perimeterPoint(
          w,
          h,
          phase * direction * (1 + (i % 3) * 0.35) + i / BLOBS,
        )

        const level = band(a, (i * 7 + 3) % 60)

        const radius =
          (150 + level * 260 + a.beat * 90) * u * T

        blob(
          ctx,
          x,
          y,
          radius,
          f.colors[i % 3],
          (0.22 + level * 0.55) * I,
        )
      }

      if (a.beat > 0.05 || a.drop > 0) {
        const hit = Math.max(a.beat, a.drop)

        const radius =
          (260 + hit * 320) * u * T

        const alpha = hit * 0.34 * I

        blob(ctx, 0, h, radius, f.colors[1], alpha)
        blob(ctx, w, h, radius, f.colors[2], alpha)
        blob(ctx, 0, 0, radius * 0.8, f.colors[0], alpha * 0.7)
        blob(ctx, w, 0, radius * 0.8, f.colors[1], alpha * 0.7)
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* PULSE                                                                      */
/* -------------------------------------------------------------------------- */

function createPulse(): AuraRenderer {
  interface Ripple {
    age: number
    colorIndex: number
    power: number
  }

  let ripples: Ripple[] = []
  let previousBeat = 0
  let colorIndex = 0

  return {
    draw(ctx, w, h, f) {
      begin(ctx, w, h, f)

      const u = unit(h)
      const a = f.audio
      const I = f.intensity
      const T = f.thickness

      const newBeat =
        a.beat > 0.82 && previousBeat <= 0.82

      const newDrop = a.drop > 0.9

      if (newBeat || newDrop) {
        ripples.push({
          age: 0,
          colorIndex: colorIndex++ % 3,
          power: 0.6 + a.energy * 0.6 + a.drop * 0.5 + a.downbeat * 0.18,
        })

        if (ripples.length > 6) {
          ripples.shift()
        }
      }

      previousBeat = a.beat

      const depth =
        (70 + a.beat * 150 + a.energy * 60 + a.drop * 110) *
        u * T

      const alpha =
        (0.2 + a.beat * 0.55 + a.energy * 0.15 + a.drop * 0.22) *
        I

      edgeGlow(ctx, w, h, 'b', depth, f.colors[1], alpha)
      edgeGlow(ctx, w, h, 't', depth, f.colors[0], alpha)
      edgeGlow(ctx, w, h, 'l', depth, f.colors[2], alpha * 0.85)
      edgeGlow(ctx, w, h, 'r', depth, f.colors[0], alpha * 0.85)

      const reach = Math.min(w, h) * 0.3 * T

      ripples = ripples.filter((ripple) => {
        ripple.age += f.dt / 1.15
        return ripple.age < 1
      })

      for (const ripple of ripples) {
        const progress =
          1 - Math.pow(1 - ripple.age, 3)

        const inset = progress * reach

        const fadeOut =
          Math.pow(1 - ripple.age, 2)

        const color = f.colors[ripple.colorIndex]

        const radius = 36 * u + inset * 0.5

        const layers = [
          [90, 0.07],
          [48, 0.12],
          [20, 0.22],
          [6, 0.5],
        ] as const

        for (const [width, layerAlpha] of layers) {
          const alphaValue =
            layerAlpha * fadeOut * ripple.power * I * 1.6

          ctx.globalAlpha =
            f.fade * Math.min(1, alphaValue)

          ctx.lineWidth = width * u * T
          ctx.strokeStyle = color

          ctx.beginPath()

          const insetX = Math.min(inset, w * 0.45)
          const insetY = Math.min(inset, h * 0.45)

          ctx.roundRect(
            insetX,
            insetY,
            Math.max(1, w - insetX * 2),
            Math.max(1, h - insetY * 2),
            radius,
          )

          ctx.stroke()
        }
      }

      ctx.globalAlpha = f.fade

      if (a.beat > 0.04 || a.drop > 0) {
        const hit = Math.max(a.beat, a.drop)

        const radius =
          (300 + hit * 340) * u * T

        const corners = [
          [0, 0, 0],
          [w, 0, 1],
          [w, h, 2],
          [0, h, 1],
        ] as const

        for (const [x, y, index] of corners) {
          blob(
            ctx,
            x,
            y,
            radius,
            f.colors[index],
            hit * 0.42 * I,
          )
        }
      }
    },
  }
}

/* -------------------------------------------------------------------------- */
/* SPECTRUM                                                                   */
/* -------------------------------------------------------------------------- */

function createSpectrum(): AuraRenderer {
  const BARS = 72

  const heights = new Float32Array(BARS)
  const peaks = new Float32Array(BARS)

  return {
    draw(ctx, w, h, f) {
      begin(ctx, w, h, f)

      const u = unit(h)
      const a = f.audio
      const I = f.intensity
      const T = f.thickness

      const barWidth = w / BARS
      const maxHeight = h * 0.36 * T

      for (let i = 0; i < BARS; i++) {
        const position =
          Math.abs((i + 0.5) / BARS * 2 - 1)

        const bandIndex = Math.min(
          62,
          Math.floor(Math.pow(position, 0.85) * 62),
        )

        const value = Math.min(
          1,
          Math.pow(
            Math.max(
              band(a, bandIndex),
              band(a, bandIndex + 1) * 0.9,
            ),
            1.1,
          ) * 1.45,
        )

        const riseSpeed = 1 - Math.exp(-f.dt * 22)
        const fallSpeed = 1 - Math.exp(-f.dt * 5)

        const smoothing =
          value > heights[i] ? riseSpeed : fallSpeed

        heights[i] +=
          (value - heights[i]) * smoothing

        peaks[i] = Math.max(
          heights[i],
          peaks[i] - f.dt * 0.35,
        )
      }

      const drawBars = (flip: boolean, scale: number) => {
        for (let i = 0; i < BARS; i++) {
          const x = i * barWidth

          const barHeight =
            (6 * u + heights[i] * maxHeight) * scale

          const color = mix(f.colors, i / BARS)

          const y0 = flip ? 0 : h
          const y1 = flip ? barHeight : h - barHeight

          const layers = [
            [2.6, 0.12, 1.25],
            [1.25, 0.32, 1],
            [0.62, 0.7, 0.92],
          ] as const

          for (const [widthFactor, alpha, extra] of layers) {
            const extension =
              (extra - 1) * barHeight

            const adjustedY =
              flip ? y1 + extension : y1 - extension

            const gradient = ctx.createLinearGradient(
              0,
              y0,
              0,
              adjustedY,
            )

            gradient.addColorStop(
              0,
              color.replace('rgb', 'rgba')
                .replace(')', `,${Math.min(1, alpha * I * 1.3)})`),
            )

            gradient.addColorStop(
              1,
              color.replace('rgb', 'rgba')
                .replace(')', ',0)'),
            )

            ctx.fillStyle = gradient

            const width = barWidth * widthFactor

            const top = Math.min(y0, adjustedY)
            const height = Math.abs(adjustedY - y0)

            ctx.beginPath()

            ctx.roundRect(
              x + barWidth / 2 - width / 2,
              top,
              width,
              height,
              Math.min(width / 2, 14 * u),
            )

            ctx.fill()
          }

          if (!flip && peaks[i] > 0.02) {
            const peakY =
              h - (6 * u + peaks[i] * maxHeight) - 7 * u

            ctx.fillStyle = rgba(
              '#ffffff',
              0.45 * I * Math.min(1, peaks[i] * 3),
            )

            ctx.fillRect(
              x + barWidth * 0.22,
              peakY,
              barWidth * 0.56,
              2.2 * u,
            )
          }
        }
      }

      drawBars(false, 1)
      drawBars(true, 0.32)

      const sideAlpha =
        (0.12 + a.mids * 0.4) * I

      edgeGlow(
        ctx, w, h, 'l',
        110 * u * T,
        f.colors[0],
        sideAlpha,
      )

      edgeGlow(
        ctx, w, h, 'r',
        110 * u * T,
        f.colors[2],
        sideAlpha,
      )
    },
  }
}

/* -------------------------------------------------------------------------- */
/* WAVE                                                                       */
/* -------------------------------------------------------------------------- */

function createWave(): AuraRenderer {
  let phase = 0

  const layers = [
    {
      frequency: 1.3,
      speed: 0.5,
      amplitude: 1,
      color: 0,
      alpha: 0.34,
      offset: 0,
    },
    {
      frequency: 2.1,
      speed: -0.7,
      amplitude: 0.7,
      color: 1,
      alpha: 0.28,
      offset: 2.1,
    },
    {
      frequency: 3.0,
      speed: 0.95,
      amplitude: 0.45,
      color: 2,
      alpha: 0.22,
      offset: 4.2,
    },
  ]

  return {
    draw(ctx, w, h, f) {
      begin(ctx, w, h, f)

      const u = unit(h)
      const a = f.audio
      const I = f.intensity
      const T = f.thickness

      phase += f.dt * (0.8 + a.energy * 2.2)

      const step = Math.max(4, 14 * u)

      const bandAt = (position: number) => {
        const x =
          Math.min(1, Math.abs(position * 2 - 1)) * 30

        const index = Math.floor(x)
        const amount = x - index

        return (
          band(a, index) +
          (band(a, index + 1) - band(a, index)) * amount
        )
      }

      const drawEdge = (
        length: number,
        strength: number,
        seed: number,
      ) => {
        const maxAmplitude =
          (34 + a.energy * 120 + a.beat * 40 + a.drop * 70) *
          u * T * strength

        for (const layer of layers) {
          const gradient = ctx.createLinearGradient(
            0,
            0,
            0,
            -maxAmplitude * layer.amplitude * 2.2 - 30 * u,
          )

          gradient.addColorStop(
            0,
            rgba(
              f.colors[layer.color],
              layer.alpha * I * (0.8 + a.energy * 0.8),
            ),
          )

          gradient.addColorStop(
            0.55,
            rgba(
              f.colors[layer.color],
              layer.alpha * I * 0.22,
            ),
          )

          gradient.addColorStop(1, rgba(f.colors[layer.color], 0))

          ctx.fillStyle = gradient

          ctx.beginPath()
          ctx.moveTo(0, 0)

          const values: number[] = []

          for (let x = 0; x <= length + step; x += step) {
            const position = x / length
            const level = bandAt(position)

            const wave =
              Math.sin(
                position * Math.PI * 2 * layer.frequency +
                phase * layer.speed * 2 +
                layer.offset +
                seed,
              ) +
              0.5 * Math.sin(
                position * Math.PI * 2 * layer.frequency * 2.3 -
                phase * layer.speed +
                seed * 2,
              )

            const value =
              (
                14 * u * T +
                maxAmplitude * (0.3 + level * 0.7)
              ) *
              layer.amplitude *
              (0.6 + 0.3 * wave) +
              5 * u

            values.push(value)

            ctx.lineTo(x, -value)
          }

          ctx.lineTo(length + step, 0)
          ctx.closePath()
          ctx.fill()

          if (layer.color === 0) {
            ctx.strokeStyle = rgba(f.colors[2], 0.32 * I)
            ctx.lineWidth = 1.4 * u

            ctx.beginPath()

            values.forEach((value, index) => {
              if (index === 0) {
                ctx.moveTo(0, -value)
              } else {
                ctx.lineTo(index * step, -value)
              }
            })

            ctx.stroke()
          }
        }
      }

      const place = (
        x: number,
        y: number,
        rotation: number,
        length: number,
        strength: number,
        seed: number,
      ) => {
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(rotation)

        drawEdge(length, strength, seed)

        ctx.restore()
      }

      place(0, h, 0, w, 1, 0)
      place(w, 0, Math.PI, w, 0.6, 2)
      place(0, 0, Math.PI / 2, h, 0.5, 4)
      place(w, h, -Math.PI / 2, h, 0.5, 6)
    },
  }
}

/* -------------------------------------------------------------------------- */
/* PRISM                                                                      */
/* -------------------------------------------------------------------------- */

function createPrism(): AuraRenderer {
  let angle = 0

  return {
    draw(ctx, w, h, f) {
      begin(ctx, w, h, f)

      const u = unit(h)
      const a = f.audio
      const I = f.intensity
      const T = f.thickness

      angle +=
        f.dt * (
          0.35 +
          a.energy * 1.1 +
          a.beat * 0.8 +
          a.drop * 0.45
        )

      if (a.bpm > 0 && a.beatConfidence > 0.35) {
        angle +=
          Math.sin(a.beatPhase * Math.PI * 2) *
          f.dt *
          0.08 *
          a.beatConfidence
      }

      const stops = (
        gradient: CanvasGradient,
        order: [number, number, number],
      ) => {
        const colors = order.map((index) => f.colors[index])

        gradient.addColorStop(0, colors[0])
        gradient.addColorStop(0.22, colors[1])
        gradient.addColorStop(0.45, colors[2])
        gradient.addColorStop(0.62, colors[1])
        gradient.addColorStop(0.82, colors[0])
        gradient.addColorStop(1, colors[0])
      }

      const energy =
        0.55 +
        a.energy * 0.7 +
        a.beat * 0.35 +
        a.drop * 0.3

      const drawPass = (
        rotation: number,
        order: [number, number, number],
        multiplier: number,
      ) => {
        const gradient = ctx.createConicGradient(
          rotation,
          w / 2,
          h / 2,
        )

        stops(gradient, order)

        ctx.strokeStyle = gradient

        const radius = 38 * u
        const passes = 14

        for (let i = 0; i < passes; i++) {
          const progress = i / (passes - 1)

          const lineWidth =
            (
              170 * Math.pow(1 - progress, 1.6) + 7
            ) *
            u *
            T *
            (1 + a.beat * 0.2)

          const alpha =
            0.028 + Math.pow(progress, 3) * 0.75

          const inset = progress * 7 * u

          ctx.globalAlpha =
            f.fade * Math.min(1, alpha * energy * I * multiplier)

          ctx.lineWidth = lineWidth

          ctx.beginPath()

          const insetX = Math.min(inset, w * 0.45)
          const insetY = Math.min(inset, h * 0.45)

          ctx.roundRect(
            insetX,
            insetY,
            Math.max(1, w - insetX * 2),
            Math.max(1, h - insetY * 2),
            Math.max(4, radius - inset),
          )

          ctx.stroke()
        }
      }

      drawPass(angle, [0, 1, 2], 1)
      drawPass(-angle * 0.7 + 1.4, [2, 0, 1], 0.55)
    },
  }
}

/* -------------------------------------------------------------------------- */
/* AMBIENT                                                                    */
/* -------------------------------------------------------------------------- */

function createAmbient(): AuraRenderer {
  return {
    draw(ctx, w, h, f) {
      begin(ctx, w, h, f)

      const u = unit(h)
      const a = f.audio
      const I = f.intensity
      const T = f.thickness
      const t = f.t

      const breathing =
        0.5 + 0.5 * Math.sin(t * 0.55)

      const depth =
        (150 + breathing * 60 + a.energy * 40) *
        u * T

      const alpha =
        (0.17 + breathing * 0.07 + a.energy * 0.1) *
        I

      edgeGlow(ctx, w, h, 't', depth, f.colors[0], alpha)
      edgeGlow(ctx, w, h, 'b', depth, f.colors[1], alpha)
      edgeGlow(ctx, w, h, 'l', depth * 0.8, f.colors[2], alpha * 0.9)
      edgeGlow(ctx, w, h, 'r', depth * 0.8, f.colors[0], alpha * 0.9)

      const radius =
        (280 + breathing * 70) * u * T

      blob(
        ctx,
        w * (0.5 + 0.5 * Math.sin(t * 0.13)),
        h,
        radius,
        f.colors[2],
        0.2 * I,
      )

      blob(
        ctx,
        w * (0.5 + 0.5 * Math.cos(t * 0.11)),
        0,
        radius,
        f.colors[1],
        0.16 * I,
      )

      blob(
        ctx,
        0,
        h * (0.5 + 0.5 * Math.sin(t * 0.09)),
        radius * 0.8,
        f.colors[0],
        0.14 * I,
      )

      blob(
        ctx,
        w,
        h * (0.5 + 0.5 * Math.cos(t * 0.1)),
        radius * 0.8,
        f.colors[1],
        0.14 * I,
      )
    },
  }
}

/* -------------------------------------------------------------------------- */
/* RENDERER FACTORY                                                           */
/* -------------------------------------------------------------------------- */

export function createRenderer(mode: AuraMode): AuraRenderer {
  switch (mode) {
    case 'pulse':
      return createPulse()

    case 'spectrum':
      return createSpectrum()

    case 'wave':
      return createWave()

    case 'prism':
      return createPrism()

    case 'ambient':
      return createAmbient()

    case 'aura':
    default:
      return createAura()
  }
}