import { clamp, type LevelsFrame } from '../shared/types'

export const BAND_COUNT = 64

export interface AudioFrame {
  /** 64 log-spaced frequency bands, 0..1, smoothed. */
  bands: Float32Array
  bass: number
  mids: number
  treble: number
  energy: number
  /** Smoothed transient pulse, strongest on kick-like low-frequency onsets. */
  beat: number
  /** Estimated tempo. Zero until enough reliable beat intervals are observed. */
  bpm: number
  /** 0..1 confidence in the current tempo estimate. */
  beatConfidence: number
  /** 0..1 position within the estimated beat interval. */
  beatPhase: number
  /** Brief energy-rise event, useful for musical drops/builds. */
  drop: number
  /** True briefly on a likely first beat of a four-beat group. */
  downbeat: number
}

export function emptyFrame(): AudioFrame {
  return {
    bands: new Float32Array(BAND_COUNT), bass: 0, mids: 0, treble: 0,
    energy: 0, beat: 0, bpm: 0, beatConfidence: 0, beatPhase: 0,
    drop: 0, downbeat: 0,
  }
}

/**
 * Lightweight real-time beat intelligence. It detects spectral-flux onsets,
 * estimates tempo from repeated onset intervals, and tracks beat phase.
 * This is a heuristic tracker, not a trained music transcription model.
 */
class BeatTracker {
  private previousBass = 0
  private bassFloor = 0.035
  private lastOnset = 0
  private onsetTimes: number[] = []
  private lastBeatTime = 0
  private beatNumber = 0
  private bpm = 0
  private confidence = 0
  private energyFloor = 0.12
  private lastDrop = 0
  private dropPulse = 0

  update(rawBass: number, energy: number, mids: number, treble: number, now: number, dt: number) {
    const bassRise = rawBass - this.previousBass
    this.bassFloor += (rawBass - this.bassFloor) * (rawBass > this.bassFloor ? 0.025 : 0.006)

    // Dynamic threshold adapts to the track's bass level and rejects low-level noise.
    const threshold = Math.max(0.105, this.bassFloor * 1.48)
    const onsetStrength = Math.max(0, bassRise) * 0.72 + Math.max(0, rawBass - threshold) * 0.42
    const onset = rawBass > threshold && bassRise > Math.max(0.018, this.bassFloor * 0.22)
      && onsetStrength > 0.055 && now - this.lastOnset > 215

    if (onset) {
      this.lastOnset = now
      this.lastBeatTime = now
      this.onsetTimes.push(now)
      this.onsetTimes = this.onsetTimes.filter((t) => now - t <= 9000).slice(-20)
      this.beatNumber++
      this.estimateTempo()
    }

    // A drop/build cue is a rapid full-spectrum energy rise over the recent floor.
    this.energyFloor += (energy - this.energyFloor) * (energy > this.energyFloor ? 0.012 : 0.0025)
    const isDrop = energy > Math.max(0.34, this.energyFloor * 1.62)
      && (mids + treble) > 0.42 && now - this.lastDrop > 1800
    if (isDrop) this.lastDrop = now
    this.dropPulse = isDrop ? 1 : this.dropPulse * Math.pow(0.025, dt)

    const beatAge = this.lastBeatTime ? (now - this.lastBeatTime) / 1000 : 99
    const beat = this.lastBeatTime ? Math.exp(-beatAge / 0.16) : 0
    const downbeat = onset && this.beatNumber % 4 === 1 ? 1 : 0
    let beatPhase = 0
    if (this.bpm > 0 && this.confidence > 0.18 && this.lastBeatTime) {
      const beatSeconds = 60 / this.bpm
      beatPhase = ((now - this.lastBeatTime) / 1000 / beatSeconds) % 1
    }

    this.previousBass = rawBass
    return {
      beat: Math.min(1, beat),
      bpm: this.confidence > 0.18 ? this.bpm : 0,
      beatConfidence: this.confidence,
      beatPhase,
      drop: this.dropPulse,
      downbeat,
    }
  }

  private estimateTempo() {
    if (this.onsetTimes.length < 4) return
    const intervals: number[] = []
    for (let i = 1; i < this.onsetTimes.length; i++) {
      const seconds = (this.onsetTimes[i] - this.onsetTimes[i - 1]) / 1000
      if (seconds >= 0.25 && seconds <= 1.25) intervals.push(seconds)
    }
    if (intervals.length < 3) return

    // Score candidate tempos by how closely onset gaps fit beat multiples.
    let bestBpm = 0
    let bestScore = 0
    for (let bpm = 70; bpm <= 180; bpm++) {
      const beatSeconds = 60 / bpm
      let score = 0
      for (const interval of intervals) {
        const multiple = Math.max(1, Math.min(4, Math.round(interval / beatSeconds)))
        const error = Math.abs(interval - multiple * beatSeconds) / beatSeconds
        score += Math.exp(-error * error * 5)
      }
      score /= intervals.length
      if (score > bestScore) { bestScore = score; bestBpm = bpm }
    }

    if (bestBpm) {
      // Avoid octave jumps where the same rhythm can be interpreted at half/double tempo.
      if (this.bpm && Math.abs(bestBpm - this.bpm) > 35 && bestScore < this.confidence + 0.12) {
        this.confidence *= 0.96
      } else {
        this.bpm = this.bpm ? this.bpm * 0.72 + bestBpm * 0.28 : bestBpm
        this.confidence = Math.min(0.96, this.confidence * 0.65 + bestScore * 0.35)
      }
    }
  }

  reset() {
    this.previousBass = 0
    this.bassFloor = 0.035
    this.lastOnset = 0
    this.onsetTimes = []
    this.lastBeatTime = 0
    this.beatNumber = 0
    this.bpm = 0
    this.confidence = 0
    this.energyFloor = 0.12
    this.lastDrop = 0
    this.dropPulse = 0
  }
}

/** Shared post-processing: smoothing, frequency groups and beat intelligence. */
export class FrameBuilder {
  frame = emptyFrame()
  private tracker = new BeatTracker()

  push(raw: Float32Array, now: number, dt: number) {
    const f = this.frame
    const attack = 1 - Math.pow(0.0005, dt)
    const release = 1 - Math.pow(0.04, dt)
    for (let i = 0; i < BAND_COUNT; i++) {
      const v = raw[i]
      f.bands[i] += (v - f.bands[i]) * (v > f.bands[i] ? attack : release)
    }
    const avg = (a: number, b: number) => {
      let total = 0
      for (let i = a; i < b; i++) total += f.bands[i]
      return total / (b - a)
    }
    f.bass = avg(0, 10)
    f.mids = avg(10, 38)
    f.treble = avg(38, BAND_COUNT)
    f.energy = clamp(f.bass * 0.45 + f.mids * 0.4 + f.treble * 0.15, 0, 1)

    let rawBass = 0
    for (let i = 0; i < 10; i++) rawBass += raw[i]
    rawBass /= 10
    const rhythm = this.tracker.update(rawBass, f.energy, f.mids, f.treble, now, dt)
    f.beat = rhythm.beat
    f.bpm = rhythm.bpm
    f.beatConfidence = rhythm.beatConfidence
    f.beatPhase = rhythm.beatPhase
    f.drop = rhythm.drop
    f.downbeat = rhythm.downbeat
    return f
  }

  reset() {
    this.frame = emptyFrame()
    this.tracker.reset()
  }
}

export type AudioSource = LevelsFrame['source']

/**
 * Captures Windows system audio (Chromium/WASAPI loopback) and turns it into
 * smoothed log-spaced frequency bands. A clearly marked simulated groove is
 * used only if loopback capture is unavailable.
 */
export class AudioEngine {
  source: AudioSource = 'idle'
  private builder = new FrameBuilder()
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private freq = new Float32Array(0)
  private edges: number[] = []
  private raw = new Float32Array(BAND_COUNT)
  private starting = false
  private peak = 0.3
  private simPhase = 0
  private lastNow = performance.now()
  private retryAt = 0

  get frame() { return this.builder.frame }

  async start(getLegacySource: () => Promise<{ id: string } | null>) {
    if (this.stream || this.starting) return
    if (performance.now() < this.retryAt) return
    this.starting = true
    try {
      let stream: MediaStream | null = null
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      } catch (error) {
        console.warn('[SOUNAURA] Loopback capture failed; trying legacy desktop capture.', error)
      }
      if (!stream || !stream.getAudioTracks().length) {
        stream?.getTracks().forEach((track) => track.stop())
        const source = await getLegacySource()
        if (!source) throw new Error('No system audio capture source is available')
        const mandatory = { chromeMediaSource: 'desktop', chromeMediaSourceId: source.id }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { mandatory },
          video: { mandatory: { ...mandatory, maxWidth: 1, maxHeight: 1, maxFrameRate: 1 } },
        } as unknown as MediaStreamConstraints)
      }
      stream.getVideoTracks().forEach((track) => track.stop())
      if (!stream.getAudioTracks().length) throw new Error('No audio track in capture stream')

      const ctx = new AudioContext()
      const sourceNode = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 4096
      analyser.smoothingTimeConstant = 0.28
      analyser.minDecibels = -88
      analyser.maxDecibels = -12
      sourceNode.connect(analyser)

      this.stream = stream
      this.ctx = ctx
      this.analyser = analyser
      this.freq = new Float32Array(analyser.frequencyBinCount)
      const nyquist = ctx.sampleRate / 2
      this.edges = []
      for (let i = 0; i <= BAND_COUNT; i++) {
        const hz = 30 * Math.pow(15000 / 30, i / BAND_COUNT)
        this.edges.push(Math.min(this.freq.length - 1, Math.round((hz / nyquist) * this.freq.length)))
      }
      this.source = 'live'
      console.info('[SOUNAURA] System audio loopback active')
    } catch (error) {
      console.warn('[SOUNAURA] Audio capture unavailable; using simulated preview groove.', error)
      this.source = 'simulated'
      this.retryAt = performance.now() + 15000
    } finally {
      this.starting = false
    }
  }

  stop() {
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined)
    this.ctx = null
    this.analyser = null
    this.source = 'idle'
    this.builder.reset()
  }

  get isCapturing() { return this.stream !== null }

  update(playing: boolean): AudioFrame {
    const now = performance.now()
    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastNow) / 1000))
    this.lastNow = now

    if (this.source === 'live' && this.analyser) {
      const track = this.stream?.getAudioTracks()[0]
      if (!track || track.readyState === 'ended') {
        this.stop()
        this.retryAt = now + 1500
        return this.builder.frame
      }
      this.analyser.getFloatFrequencyData(this.freq)
      const min = this.analyser.minDecibels
      const range = this.analyser.maxDecibels - min
      let frameMax = 0
      for (let band = 0; band < BAND_COUNT; band++) {
        const from = this.edges[band]
        const to = Math.max(from + 1, this.edges[band + 1])
        let maximum = -Infinity
        for (let i = from; i < to; i++) if (this.freq[i] > maximum) maximum = this.freq[i]
        let value = clamp((maximum - min) / range, 0, 1)
        value *= 0.85 + (band / BAND_COUNT) * 0.55
        this.raw[band] = value
        if (value > frameMax) frameMax = value
      }
      this.peak = Math.max(frameMax, this.peak * Math.pow(0.8, dt))
      const gain = 0.85 / Math.max(this.peak, 0.35)
      for (let band = 0; band < BAND_COUNT; band++) this.raw[band] = clamp(this.raw[band] * gain, 0, 1)
      return this.builder.push(this.raw, now, dt)
    }

    if (playing) {
      this.simPhase += dt
      const beatLength = 60 / 118
      const phase = (this.simPhase % beatLength) / beatLength
      const kick = Math.pow(1 - phase, 3)
      for (let band = 0; band < BAND_COUNT; band++) {
        const position = band / BAND_COUNT
        const base = 0.28 + 0.2 * Math.sin(this.simPhase * (0.6 + position * 2.4) + band * 0.9)
        const body = (1 - position) * kick * 0.7
        this.raw[band] = clamp(base * (1 - position * 0.55) + body, 0, 1)
      }
    } else {
      this.raw.fill(0)
    }
    return this.builder.push(this.raw, now, dt)
  }
}

/** Fake audio for the settings previews. */
export function createPreviewAudio() {
  const builder = new FrameBuilder()
  const raw = new Float32Array(BAND_COUNT)
  let phase = Math.random() * 10
  let last = performance.now()
  return (): AudioFrame => {
    const now = performance.now()
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    phase += dt
    const beatLen = 60 / 112
    const ph = (phase % beatLen) / beatLen
    const kick = Math.pow(1 - ph, 3)
    for (let b = 0; b < BAND_COUNT; b++) {
      const t = b / BAND_COUNT
      const base = 0.3 + 0.22 * Math.sin(phase * (0.7 + t * 2.2) + b * 0.8)
      raw[b] = clamp(base * (1 - t * 0.5) + (1 - t) * kick * 0.65, 0, 1)
    }
    return builder.push(raw, now, dt)
  }
}
