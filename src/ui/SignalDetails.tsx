import type { EngineState } from '../engine/PulseEngine.ts'
import { MAX_BPM, MIN_BPM, type PulseEstimate } from '../signal/pulse.ts'

const W = 320
const H = 110
const BASE = 90
const x = (bpm: number) => ((bpm - MIN_BPM) / (MAX_BPM - MIN_BPM)) * W

export function SignalDetails({ state }: { state: EngineState }) {
  const { debug, estimate, camera } = state
  const on = camera === 'on'
  return (
    <details className="details">
      <summary>Signal details</summary>
      {estimate ? (
        <Spectrum estimate={estimate} />
      ) : (
        <p className="muted">The frequency spectrum appears after 10 seconds of measuring.</p>
      )}
      <dl>
        <Row name="Strongest frequency" value={estimate ? `${estimate.bpm.toFixed(1)} BPM` : '–'} />
        <Row name="Power at that frequency" value={estimate ? percent(estimate.concentration) : '–'} />
        <Row name="Forehead colour (R, G, B)" value={debug.color?.map((c) => c.toFixed(1)).join(', ') ?? '–'} />
        <Row name="Frame rate" value={on ? `${debug.fps.toFixed(0)} fps` : '–'} />
        <Row name="Head movement" value={on ? `${debug.motion.toFixed(2)} face widths/s` : '–'} />
        <Row name="Exposure locked" value={debug.locked ? 'Yes' : 'No'} />
      </dl>
    </details>
  )
}

function Spectrum({ estimate }: { estimate: PulseEstimate }) {
  const { power, minBpm, stepBpm } = estimate.spectrum
  const max = Math.max(...power)
  const line = Array.from(power, (p, i) => `${x(minBpm + i * stepBpm).toFixed(1)},${(BASE - (p / max) * 68).toFixed(1)}`)
  const peak = x(estimate.bpm)
  return (
    <figure>
      <figcaption>Signal strength by frequency (BPM)</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Spectrum, strongest at ${estimate.bpm.toFixed(0)} BPM`}>
        <line x1="0" x2={W} y1={BASE} y2={BASE} className="axis" />
        {[60, 90, 120, 150, 180].map((bpm) => (
          <text key={bpm} x={x(bpm)} y={H - 4} textAnchor="middle">
            {bpm}
          </text>
        ))}
        <polyline points={line.join(' ')} />
        <circle cx={peak} cy={BASE - 68} r="4" />
        <text x={peak + (peak > W - 50 ? -9 : 9)} y={BASE - 66} className="peak" textAnchor={peak > W - 50 ? 'end' : 'start'}>
          {estimate.bpm.toFixed(0)}
        </text>
      </svg>
    </figure>
  )
}

function Row({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  )
}

const percent = (v: number) => `${Math.round(v * 100)}%`
