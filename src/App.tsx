import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PulseEngine, READING_SECONDS, type EngineState, type Hint, type Mode } from './engine/PulseEngine.ts'
import { loadFaceLight, storeFaceLight } from './storage/faceLight.ts'
import { loadReadings, storeReadings, type Reading } from './storage/readings.ts'
import { MIN_WINDOW_SECONDS } from './signal/pulse.ts'
import { HdrLight } from './ui/HdrLight.tsx'
import { History } from './ui/History.tsx'
import { SignalDetails } from './ui/SignalDetails.tsx'
import { Strip } from './ui/Strip.tsx'

const HINTS: Record<Hint, string> = {
  'no-face': 'Point the camera at a face, with the forehead uncovered',
  restarted: 'Lost the face, so the reading started over',
  'too-dark': 'Too dark. Face a window or a lamp',
  'too-bright': 'Too bright. Move out of direct light',
  'too-far': 'Move closer',
  moving: 'Hold still',
  'low-fps': 'The camera is running slowly. More light helps',
}

export default function App() {
  const [engine] = useState(() => new PulseEngine())
  const state = useSyncExternalStore(engine.subscribe, engine.getState)
  const video = useRef<HTMLVideoElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const [readings, setReadings] = useState(loadReadings)
  const [faceLight, setFaceLight] = useState(loadFaceLight)
  const [storageFailed, setStorageFailed] = useState(false)

  useEffect(() => {
    engine.attach(video.current!, overlay.current!)
    // Phones freeze the camera in the background; release it instead of resuming a stale stream.
    const onHide = () => {
      if (document.hidden && engine.getState().camera !== 'off') engine.stopCamera()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      engine.stopCamera()
    }
  }, [engine])

  const change = (edit: (current: Reading[]) => Reading[]) => {
    // Re-read so a second open tab's readings aren't overwritten.
    const next = edit(loadReadings())
    setStorageFailed(!storeReadings(next))
    setReadings(next)
  }

  const save = (s: EngineState) => {
    if (s.bpm === null || !s.estimate) return
    const quality = s.estimate.quality === 'poor' ? 'fair' : s.estimate.quality
    const reading: Reading = { id: `${Date.now()}`, at: Date.now(), bpm: s.bpm, quality, mode: s.mode }
    change((current) => [reading, ...current])
  }

  // Timed readings save themselves the moment they finish.
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  useEffect(() => {
    let previous = engine.getState().phase
    return engine.subscribe(() => {
      const s = engine.getState()
      const finished = s.phase === 'done' && previous !== 'done'
      previous = s.phase
      if (finished) saveRef.current(s)
    })
  }, [engine])

  const on = state.camera === 'on'
  const running = state.phase !== 'idle' && state.phase !== 'done'
  // Mirrored means the camera really in use faces the user, and so does the screen.
  const selfie = on && state.mirrored
  const lit = selfie && faceLight

  const toggleFaceLight = (enabled: boolean) => {
    setFaceLight(enabled)
    storeFaceLight(enabled)
  }

  return (
    <main>
      <div className={`viewfinder ${state.mirrored ? 'mirrored' : ''} ${lit ? 'lit' : ''}`}>
        {lit && <HdrLight />}
        <video ref={video} playsInline muted />
        <canvas ref={overlay} aria-hidden="true" />
        {!on && (
          <div className="cover">
            {state.camera === 'starting' ? (
              <p>Starting the camera and face tracking…</p>
            ) : (
              <>
                <h1>Pulse from your forehead</h1>
                <p>
                  Each heartbeat changes the colour of your skin very slightly. The camera can pick that up. Video
                  stays on this device.
                </p>
                {state.error && <p className="error" role="alert">{state.error}</p>}
                <button type="button" className="primary" onClick={() => engine.startCamera()}>
                  Turn on camera
                </button>
              </>
            )}
          </div>
        )}
        {on && (
          <>
            <div className="camera-buttons">
              <button type="button" onClick={() => engine.stopCamera()}>
                Turn off
              </button>
              <button
                type="button"
                onClick={() => engine.startCamera(state.facing === 'user' ? 'environment' : 'user')}
              >
                {state.facing === 'user' ? 'Use back camera' : 'Use front camera'}
              </button>
            </div>
            <p className="hint" role="status">
              {state.phase !== 'done' && state.hint && (
                <span>
                  {state.hint === 'too-dark' && selfie && !faceLight && !running
                    ? 'Too dark. Turn on the face light or face a lamp'
                    : HINTS[state.hint]}
                </span>
              )}
            </p>
          </>
        )}
      </div>

      <section className="panel">
        {selfie && (
          // Locked while measuring: a jump in light would swamp the pulse signal.
          <label className="face-light">
            <span>
              Face light
              <small>Bright frame around the preview. Turn screen brightness up</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={faceLight}
              disabled={running}
              onChange={(event) => toggleFaceLight(event.target.checked)}
            />
          </label>
        )}
        <Readout state={state} />
        <Strip wave={state.wave} />
        {state.phase === 'measuring' && state.mode === 'timed' && (
          <progress max={READING_SECONDS} value={state.elapsed} aria-label="Reading progress" />
        )}
        <div className="controls">
          <div className="modes" role="group" aria-label="Measurement type">
            {(['timed', 'live'] as Mode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={state.mode === mode}
                disabled={running}
                onClick={() => engine.setMode(mode)}
              >
                {mode === 'timed' ? '30 s reading' : 'Live'}
              </button>
            ))}
          </div>
          {running ? (
            <button type="button" className="secondary" onClick={() => engine.stopMeasurement()}>
              Stop
            </button>
          ) : (
            <button type="button" className="primary" disabled={!on} onClick={() => engine.startMeasurement()}>
              {state.phase === 'done' ? 'Measure again' : 'Start'}
            </button>
          )}
        </div>
        {state.mode === 'live' && state.phase === 'measuring' && (
          <button type="button" className="quiet" disabled={state.bpm === null} onClick={() => save(state)}>
            Save this reading
          </button>
        )}
      </section>

      <SignalDetails state={state} />
      {storageFailed && <p className="error" role="alert">This browser blocked storage, so readings will be lost when you close the app.</p>}
      <History readings={readings} onDelete={(id) => change((all) => all.filter((r) => r.id !== id))} />
      <p className="muted footnote">
        An estimate for curiosity, not a medical device. Don’t use it to make health decisions.
      </p>
    </main>
  )
}

function Readout({ state }: { state: EngineState }) {
  return (
    <div className="readout">
      <p className="bpm">
        <strong>{state.bpm === null ? '––' : Math.round(state.bpm)}</strong> BPM
      </p>
      <p className="status" aria-live="polite">{describe(state)}</p>
    </div>
  )
}

function describe({ camera, phase, mode, elapsed, bpm, estimate }: EngineState): string {
  if (camera !== 'on') return 'Camera is off'
  switch (phase) {
    case 'idle':
      return 'Hold the phone steady, then press Start'
    case 'waiting':
      return 'Looking for a face'
    case 'settling':
      return 'Hold still'
    case 'done':
      return bpm === null
        ? 'No reliable pulse found. Try brighter, even light and keep your head still'
        : `${estimate?.quality === 'good' ? 'Good' : 'Fair'} signal, saved below`
    case 'measuring':
      if (mode === 'timed') return `${Math.max(0, Math.ceil(READING_SECONDS - elapsed))} s left, hold still`
      if (elapsed < MIN_WINDOW_SECONDS) return `First result in ${Math.ceil(MIN_WINDOW_SECONDS - elapsed)} s`
      if (bpm === null) return 'Signal too weak for a number'
      return estimate?.quality === 'good' ? 'Good signal' : estimate?.quality === 'fair' ? 'Fair signal' : 'Signal is weakening'
  }
}
