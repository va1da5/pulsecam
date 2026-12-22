/**
 * Remote photoplethysmography: recovers the pulse from tiny colour changes in skin.
 *
 * Pipeline: uneven camera samples -> uniform resampling -> POS projection
 * (Wang et al. 2017, "Algorithmic Principles of Remote PPG") -> Welch spectrum -> peak.
 */

export interface ColorSample {
  /** Milliseconds, monotonic. */
  t: number
  r: number
  g: number
  b: number
}

export interface PulseEstimate {
  bpm: number
  /** Share of in-band power explained by the pulse and its first harmonic, 0..1. */
  concentration: number
  quality: Quality
  spectrum: Spectrum
}

export interface Spectrum {
  minBpm: number
  stepBpm: number
  power: Float64Array
}

export type Quality = 'poor' | 'fair' | 'good'

export const SAMPLE_RATE = 30
export const MIN_BPM = 42
export const MAX_BPM = 200
/** Below this the spectrum is too coarse to name a rate. */
export const MIN_WINDOW_SECONDS = 10

const STEP_BPM = 0.5
const POS_WINDOW = Math.round(1.6 * SAMPLE_RATE)
const SEGMENT_SECONDS = 15
/** Half-width of the band counted as belonging to a peak (Hann main lobe). */
const PEAK_HALF_WIDTH_BPM = 9

/**
 * Calibrated in pulse.test.ts: sensor noise with no pulse in it must land in
 * "poor" at both the live (10-15 s) and timed (30 s) window lengths.
 */
const FAIR = { short: 0.58, long: 0.42 }
const GOOD = { short: 0.72, long: 0.6 }

type Rgb = [Float64Array, Float64Array, Float64Array]

export function resample(samples: readonly ColorSample[]): Rgb {
  if (samples.length < 2) return [new Float64Array(), new Float64Array(), new Float64Array()]
  const start = samples[0].t
  const length = Math.floor(((samples[samples.length - 1].t - start) / 1000) * SAMPLE_RATE) + 1
  const out: Rgb = [new Float64Array(length), new Float64Array(length), new Float64Array(length)]
  let j = 0
  for (let i = 0; i < length; i++) {
    const t = start + (i * 1000) / SAMPLE_RATE
    while (j < samples.length - 2 && samples[j + 1].t < t) j++
    const a = samples[j]
    const b = samples[j + 1]
    const k = b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 0
    out[0][i] = a.r + (b.r - a.r) * k
    out[1][i] = a.g + (b.g - a.g) * k
    out[2][i] = a.b + (b.b - a.b) * k
  }
  return out
}

/** Projects RGB onto the plane orthogonal to skin tone, cancelling brightness changes. */
export function posProjection([r, g, b]: Rgb): Float64Array {
  const n = r.length
  const out = new Float64Array(n)
  const counts = new Float64Array(n)
  const w = POS_WINDOW
  const s1 = new Float64Array(w)
  const s2 = new Float64Array(w)
  for (let start = 0; start + w <= n; start++) {
    const mr = mean(r, start, w)
    const mg = mean(g, start, w)
    const mb = mean(b, start, w)
    if (mr <= 0 || mg <= 0 || mb <= 0) continue
    for (let i = 0; i < w; i++) {
      const rn = r[start + i] / mr
      const gn = g[start + i] / mg
      const bn = b[start + i] / mb
      s1[i] = gn - bn
      s2[i] = gn + bn - 2 * rn
    }
    const sd2 = std(s2)
    const alpha = sd2 > 0 ? std(s1) / sd2 : 0
    const offset = mean(s1, 0, w) + alpha * mean(s2, 0, w)
    for (let i = 0; i < w; i++) {
      out[start + i] += s1[i] + alpha * s2[i] - offset
      counts[start + i]++
    }
  }
  // Samples at the edges are covered by fewer windows; keep the amplitude even.
  for (let i = 0; i < n; i++) if (counts[i] > 0) out[i] /= counts[i]
  return out
}

/** Averaged periodogram over half-overlapping Hann segments, on a BPM grid. */
export function welchSpectrum(signal: Float64Array): Spectrum {
  const bins = Math.round((MAX_BPM - MIN_BPM) / STEP_BPM) + 1
  const power = new Float64Array(bins)
  const segment = Math.min(signal.length, SEGMENT_SECONDS * SAMPLE_RATE)
  const count = 1 + Math.round((signal.length - segment) / (segment / 2))
  const x = new Float64Array(segment)
  for (let s = 0; s < count; s++) {
    const start = count > 1 ? Math.floor((s * (signal.length - segment)) / (count - 1)) : 0
    const m = mean(signal, start, segment)
    let energy = 0
    for (let i = 0; i < segment; i++) {
      const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (segment - 1))
      x[i] = (signal[start + i] - m) * hann
      energy += x[i] * x[i]
    }
    if (energy === 0) continue
    for (let k = 0; k < bins; k++) {
      // Goertzel recurrence; normalised so one burst of motion can't dominate the average.
      const c = 2 * Math.cos((2 * Math.PI * (MIN_BPM + k * STEP_BPM)) / 60 / SAMPLE_RATE)
      let p1 = 0
      let p2 = 0
      for (let i = 0; i < segment; i++) {
        const p0 = x[i] + c * p1 - p2
        p2 = p1
        p1 = p0
      }
      power[k] += (p1 * p1 + p2 * p2 - c * p1 * p2) / energy
    }
  }
  return { minBpm: MIN_BPM, stepBpm: STEP_BPM, power }
}

export function estimatePulse(samples: readonly ColorSample[]): PulseEstimate | null {
  if (durationSeconds(samples) < MIN_WINDOW_SECONDS) return null
  const signal = posProjection(resample(samples))
  const spectrum = welchSpectrum(signal)
  const { power } = spectrum

  let peak = 0
  let total = 0
  for (let k = 0; k < power.length; k++) {
    total += power[k]
    if (power[k] > power[peak]) peak = k
  }
  if (total === 0) return null

  const bpm = MIN_BPM + (peak + parabolicOffset(power, peak)) * STEP_BPM
  let explained = 0
  for (let k = 0; k < power.length; k++) {
    const f = MIN_BPM + k * STEP_BPM
    if (Math.abs(f - bpm) <= PEAK_HALF_WIDTH_BPM || Math.abs(f - 2 * bpm) <= PEAK_HALF_WIDTH_BPM) {
      explained += power[k]
    }
  }
  const concentration = explained / total
  const length = signal.length > 1.5 * SEGMENT_SECONDS * SAMPLE_RATE ? 'long' : 'short'
  const quality =
    concentration >= GOOD[length] ? 'good' : concentration >= FAIR[length] ? 'fair' : 'poor'
  return { bpm, concentration, quality, spectrum }
}

/** Smoothed pulse wave for display only; `seconds` most recent, scaled to about -1..1. */
export function pulseWave(samples: readonly ColorSample[], seconds: number): Float64Array {
  const last = samples.at(-1)
  if (!last) return new Float64Array()
  // One extra POS window in front so the visible part has settled.
  const recent = samples.filter((s) => last.t - s.t <= (seconds + 1.6) * 1000)
  const raw = posProjection(resample(recent))
  const smooth = movingAverage(raw, 5)
  const visible = smooth.slice(Math.max(0, smooth.length - Math.round(seconds * SAMPLE_RATE)))
  const scale = 2.2 * std(visible)
  return scale > 0 ? visible.map((v) => v / scale) : visible
}

export function durationSeconds(samples: readonly ColorSample[]): number {
  return samples.length < 2 ? 0 : (samples[samples.length - 1].t - samples[0].t) / 1000
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function parabolicOffset(p: Float64Array, k: number): number {
  if (k === 0 || k === p.length - 1) return 0
  const d = p[k - 1] - 2 * p[k] + p[k + 1]
  return d === 0 ? 0 : (0.5 * (p[k - 1] - p[k + 1])) / d
}

function movingAverage(x: Float64Array, width: number): Float64Array {
  const half = width >> 1
  return x.map((_, i) => {
    const from = Math.max(0, i - half)
    return mean(x, from, Math.min(x.length, i + half + 1) - from)
  })
}

function mean(x: Float64Array, start: number, length: number): number {
  let sum = 0
  for (let i = start; i < start + length; i++) sum += x[i]
  return length ? sum / length : 0
}

function std(x: Float64Array): number {
  const m = mean(x, 0, x.length)
  let sum = 0
  for (const v of x) sum += (v - m) ** 2
  return x.length ? Math.sqrt(sum / x.length) : 0
}
