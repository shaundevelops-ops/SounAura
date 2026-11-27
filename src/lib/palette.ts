import { DEFAULT_PALETTE, type Palette } from '../shared/types'
import { hslToHex, rgbToHsl } from '../shared/color'

interface Bucket { r: number; g: number; b: number; count: number }

/**
 * Pull a vivid 3-colour palette out of album art.
 * Greys and near-black/white are down-weighted so the aura always has real colour.
 */
export function extractPalette(imageUrl?: string): Promise<Palette> {
  return new Promise((resolve) => {
    if (!imageUrl) return resolve(DEFAULT_PALETTE)

    const image = new Image()
    image.onload = () => {
      try {
        const size = 40
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve(DEFAULT_PALETTE)
        ctx.drawImage(image, 0, 0, size, size)
        const data = ctx.getImageData(0, 0, size, size).data

        const buckets = new Map<number, Bucket>()
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 140) continue
          const r = data[i], g = data[i + 1], b = data[i + 2]
          // 12 hue sectors × 3 lightness bands keeps similar colours together.
          const { h, s, l } = rgbToHsl(r, g, b)
          const key = Math.floor(h / 30) * 10 + (s < 0.18 ? 0 : 1) * 3 + (l < 0.3 ? 0 : l < 0.7 ? 1 : 2)
          const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, count: 0 }
          bucket.r += r; bucket.g += g; bucket.b += b; bucket.count += 1
          buckets.set(key, bucket)
        }

        const scored = [...buckets.values()].map((bucket) => {
          const r = bucket.r / bucket.count, g = bucket.g / bucket.count, b = bucket.b / bucket.count
          const hsl = rgbToHsl(r, g, b)
          const lightnessFit = 1 - Math.abs(hsl.l - 0.5) * 1.4
          const score = bucket.count * (0.15 + hsl.s * 1.6) * Math.max(0.1, lightnessFit)
          return { hsl, score }
        }).sort((a, b) => b.score - a.score)

        if (!scored.length) return resolve(DEFAULT_PALETTE)

        const first = scored[0].hsl
        const hueDistance = (a: number, b: number) => {
          const d = Math.abs(a - b) % 360
          return d > 180 ? 360 - d : d
        }
        const second = scored.find((c) => hueDistance(c.hsl.h, first.h) > 35 && c.hsl.s > 0.2)?.hsl
          ?? { h: first.h + 40, s: first.s, l: first.l }
        const third = scored.find((c) => hueDistance(c.hsl.h, first.h) > 20 && c !== scored[0] && c.hsl.h !== second.h)?.hsl
          ?? { h: first.h - 40, s: first.s, l: first.l }

        // Make sure every colour is bright and saturated enough to glow.
        const vivid = (c: { h: number; s: number; l: number }, lift = 0) =>
          hslToHex(c.h, Math.min(1, Math.max(0.55, c.s * 1.15)), Math.min(0.68, Math.max(0.5, c.l + lift)))

        resolve({ primary: vivid(first), secondary: vivid(second), accent: vivid(third, 0.06) })
      } catch {
        resolve(DEFAULT_PALETTE)
      }
    }
    image.onerror = () => resolve(DEFAULT_PALETTE)
    image.src = imageUrl
  })
}
