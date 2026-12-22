import { describe, expect, test } from 'vitest'
import { estimatePulse, median, pulseWave } from './pulse.ts'
import { syntheticForehead } from './synthetic.ts'

const seeds = Array.from({ length: 60 }, (_, i) => i + 1)

describe('estimatePulse', () => {
  test.each([48, 60, 72, 95, 130, 175])('recovers %i BPM from a 30 s reading', (bpm) => {
    const result = estimatePulse(syntheticForehead({ seconds: 30.1, bpm, pulse: 0.005, noise: 0.002 }))
    expect(Math.abs(result!.bpm - bpm)).toBeLessThan(1)
    expect(result!.quality).toBe('good')
  })

  test('works at the 15 fps phones drop to in dim light', () => {
    const result = estimatePulse(
      syntheticForehead({ seconds: 30.1, bpm: 84, pulse: 0.005, noise: 0.002, fps: 15 }),
    )
    expect(Math.abs(result!.bpm - 84)).toBeLessThan(1)
  })

  test('ignores brightness changes much larger than the pulse', () => {
    const result = estimatePulse(
      syntheticForehead({ seconds: 30.1, bpm: 70, pulse: 0.005, noise: 0.002, flicker: 0.03, flickerBpm: 110 }),
    )
    expect(Math.abs(result!.bpm - 70)).toBeLessThan(1)
  })

  test.each([10.1, 15.1, 30.1])('rates pulseless noise over %f s as poor', (seconds) => {
    const accepted = seeds.filter((seed) => {
      const samples = syntheticForehead({ seconds, bpm: 70, pulse: 0, noise: 0.002, seed })
      return estimatePulse(samples)!.quality !== 'poor'
    })
    expect(accepted.length).toBeLessThanOrEqual(1)
  })

  test('returns nothing for too little or constant data', () => {
    expect(estimatePulse([])).toBeNull()
    expect(estimatePulse(syntheticForehead({ seconds: 5, bpm: 70, pulse: 0.005, noise: 0.002 }))).toBeNull()
    const flat = Array.from({ length: 400 }, (_, i) => ({ t: i * 33, r: 150, g: 110, b: 90 }))
    expect(estimatePulse(flat)).toBeNull()
  })
})

test('pulseWave returns only the requested span', () => {
  const wave = pulseWave(syntheticForehead({ seconds: 20, bpm: 70, pulse: 0.005, noise: 0.001 }), 6)
  expect(wave).toHaveLength(180)
  expect(pulseWave([], 6)).toHaveLength(0)
})

test('median', () => {
  expect(median([3, 1, 2])).toBe(2)
  expect(median([4, 1, 2, 3])).toBe(2.5)
})
