import { useEffect, useRef } from 'react'
import { WAVE_SECONDS } from '../engine/PulseEngine.ts'
import { SAMPLE_RATE } from '../signal/pulse.ts'

/** Pulse trace on chart paper: one bold square per second. */
export function Strip({ wave }: { wave: Float64Array }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const ratio = window.devicePixelRatio || 1
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const ctx = canvas.getContext('2d')!
    ctx.scale(ratio, ratio)

    const second = width / WAVE_SECONDS
    const cell = second / 5
    ctx.lineWidth = 1
    for (const [step, color] of [[cell, '#f7dedd'], [second, '#eebfbd']] as const) {
      ctx.strokeStyle = color
      ctx.beginPath()
      for (let x = step; x < width - 1; x += step) {
        ctx.moveTo(Math.round(x) + 0.5, 0)
        ctx.lineTo(Math.round(x) + 0.5, height)
      }
      for (let y = step; y < height - 1; y += step) {
        ctx.moveTo(0, Math.round(y) + 0.5)
        ctx.lineTo(width, Math.round(y) + 0.5)
      }
      ctx.stroke()
    }

    ctx.strokeStyle = '#1b2130'
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    ctx.beginPath()
    const offset = WAVE_SECONDS * SAMPLE_RATE - wave.length
    wave.forEach((v, i) => {
      const y = height / 2 - Math.max(-1.15, Math.min(1.15, v)) * height * 0.38
      ctx.lineTo(((offset + i) / (WAVE_SECONDS * SAMPLE_RATE)) * width, y)
    })
    ctx.stroke()
  }, [wave])

  return <canvas ref={ref} className="strip" role="img" aria-label="Pulse signal, last 6 seconds" />
}
