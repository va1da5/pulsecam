import type { Mode } from '../engine/PulseEngine.ts'
import type { Quality } from '../signal/pulse.ts'

export interface Reading {
  id: string
  /** Epoch milliseconds. */
  at: number
  bpm: number
  quality: Quality
  mode: Mode
}

const KEY = 'pulse-readings'
const LIMIT = 200

export function loadReadings(): Reading[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Newest first. Returns false when the browser refuses storage (e.g. private mode). */
export function storeReadings(readings: Reading[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(readings.slice(0, LIMIT)))
    return true
  } catch {
    return false
  }
}
