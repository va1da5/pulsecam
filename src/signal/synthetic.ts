import type { ColorSample } from './pulse.ts'

export interface SyntheticOptions {
  seconds: number
  bpm: number
  /** Relative green amplitude of the pulse; real faces are around 0.002-0.01. */
  pulse: number
  /** Relative per-channel noise after averaging the forehead. */
  noise: number
  fps?: number
  /** Relative amplitude of shared brightness wobble at `flickerBpm`. */
  flicker?: number
  flickerBpm?: number
  seed?: number
}

/** Simulated forehead colour for tests: skin tone, pulse, camera noise, lighting changes. */
export function syntheticForehead(o: SyntheticOptions): ColorSample[] {
  const random = mulberry32(o.seed ?? 1)
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  const fps = o.fps ?? 30
  return Array.from({ length: Math.round(o.seconds * fps) + 1 }, (_, i) => {
    const s = i / fps
    const phase = 2 * Math.PI * (o.bpm / 60) * s
    const beat = o.pulse * (Math.sin(phase) + 0.3 * Math.sin(2 * phase + 0.6))
    const light =
      1 + 0.02 * Math.sin(s * 0.4) + (o.flicker ?? 0) * Math.sin((2 * Math.PI * (o.flickerBpm ?? 0) * s) / 60)
    const channel = (base: number, gain: number) => base * light * (1 + gain * beat + o.noise * gauss())
    return {
      t: 1000 + s * 1000 + (random() - 0.5) * 8,
      r: channel(170, 0.4),
      g: channel(120, 1),
      b: channel(100, 0.7),
    }
  })
}

function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
