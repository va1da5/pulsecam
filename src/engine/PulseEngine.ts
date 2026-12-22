import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import {
  durationSeconds,
  estimatePulse,
  median,
  MIN_WINDOW_SECONDS,
  pulseWave,
  type ColorSample,
  type PulseEstimate,
} from '../signal/pulse.ts'
import { openCamera, setImageLock, type Facing } from './camera.ts'
import {
  distance,
  ForeheadSampler,
  loadFaceLandmarker,
  locateFace,
  smoothFace,
  type Face,
} from './forehead.ts'

export const READING_SECONDS = 30
export const WAVE_SECONDS = 6

const SETTLE_SECONDS = 1.5
const LIVE_WINDOW_SECONDS = 15
const DETECT_EVERY_MS = 100
const FACE_LOST_MS = 600
const EMIT_EVERY_MS = 100
const ESTIMATE_EVERY_MS = 1000
/** Live BPM is the median of accepted estimates this recent. */
const LIVE_MEMORY_MS = 6000

export type Mode = 'timed' | 'live'

/** idle: camera on, nothing measured. waiting/settling: getting a steady face first. */
export type Phase = 'idle' | 'waiting' | 'settling' | 'measuring' | 'done'

export type Hint =
  | 'no-face'
  | 'restarted'
  | 'too-dark'
  | 'too-bright'
  | 'too-far'
  | 'moving'
  | 'low-fps'

export interface EngineState {
  camera: 'off' | 'starting' | 'on'
  facing: Facing
  mirrored: boolean
  error: string | null
  mode: Mode
  phase: Phase
  /** Seconds of usable signal in the current measurement. */
  elapsed: number
  hint: Hint | null
  /** Live: smoothed rate. Timed: the final result. Null when there is nothing trustworthy. */
  bpm: number | null
  estimate: PulseEstimate | null
  wave: Float64Array
  debug: { fps: number; motion: number; color: [number, number, number] | null; locked: boolean }
}

const INITIAL: EngineState = {
  camera: 'off',
  facing: 'user',
  mirrored: true,
  error: null,
  mode: 'timed',
  phase: 'idle',
  elapsed: 0,
  hint: null,
  bpm: null,
  estimate: null,
  wave: new Float64Array(),
  debug: { fps: 0, motion: 0, color: null, locked: false },
}

/** Owns the camera, face tracking and measurement loop; React only reads its state. */
export class PulseEngine {
  private state = INITIAL
  private listeners = new Set<() => void>()

  private video: HTMLVideoElement | null = null
  private overlay: HTMLCanvasElement | null = null
  private stream: MediaStream | null = null
  private landmarker: Promise<FaceLandmarker> | null = null
  private detector: FaceLandmarker | null = null
  private sampler = new ForeheadSampler()
  private wakeLock: WakeLockSentinel | null = null
  /** Bumped on every start/stop so late async work and old frame loops give up. */
  private session = 0

  private samples: ColorSample[] = []
  private face: Face | null = null
  private faceSeenAt = 0
  private detectedAt = 0
  private motion = 0
  private usable = 1
  private restarted = false
  private settleFrom = 0
  private emittedAt = 0
  private estimatedAt = 0
  private accepted: { t: number; bpm: number }[] = []

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getState = () => this.state

  attach(video: HTMLVideoElement, overlay: HTMLCanvasElement) {
    this.video = video
    this.overlay = overlay
  }

  setMode(mode: Mode) {
    if (this.state.phase !== 'idle' && this.state.phase !== 'done') return
    this.update({ mode, phase: 'idle', bpm: null, estimate: null, elapsed: 0 })
  }

  async startCamera(facing: Facing = this.state.facing) {
    this.release()
    const session = this.session
    this.update({
      ...INITIAL,
      mode: this.state.mode,
      camera: 'starting',
      facing,
      mirrored: facing === 'user',
    })
    let stream: MediaStream | null = null
    try {
      stream = await openCamera(facing)
      if (session !== this.session) return stopStream(stream)
      this.stream = stream
      const track = stream.getVideoTracks()[0]
      track.addEventListener('ended', () => {
        if (session === this.session) this.stopCamera('The camera was turned off by the system.')
      })
      const video = this.video!
      video.srcObject = stream
      await video.play()
      this.landmarker ??= loadFaceLandmarker()
      this.detector = await this.landmarker.catch((error) => {
        this.landmarker = null
        throw new Error('Face tracking could not load. Check your connection and try again.', {
          cause: error,
        })
      })
      if (session !== this.session) return
      // A laptop may only have a front camera even when the back one was asked for.
      const actual = track.getSettings().facingMode ?? facing
      this.update({ camera: 'on', mirrored: actual !== 'environment' })
      void this.keepAwake(session)
      this.loop(session)
    } catch (error) {
      if (session !== this.session) return
      this.stopCamera(error instanceof Error ? error.message : 'The camera could not start.')
    }
  }

  stopCamera(error: string | null = null) {
    this.release()
    this.update({ ...INITIAL, mode: this.state.mode, facing: this.state.facing, error })
  }

  startMeasurement() {
    if (this.state.camera !== 'on') return
    this.clearSignal()
    this.restarted = false
    this.update({ phase: 'waiting', bpm: null, estimate: null, elapsed: 0 })
  }

  stopMeasurement() {
    this.lockImage(false)
    this.update({ phase: 'idle', bpm: null, estimate: null, elapsed: 0 })
  }

  private release() {
    this.session++
    if (this.stream) stopStream(this.stream)
    this.stream = null
    if (this.video) this.video.srcObject = null
    this.overlay?.getContext('2d')?.clearRect(0, 0, this.overlay.width, this.overlay.height)
    void this.wakeLock?.release().catch(() => {})
    this.wakeLock = null
    this.face = null
    this.clearSignal()
  }

  private clearSignal() {
    this.samples = []
    this.accepted = []
    this.estimatedAt = 0
  }

  private async keepAwake(session: number) {
    try {
      const lock = await navigator.wakeLock?.request('screen')
      if (session === this.session) this.wakeLock = lock ?? null
      else await lock?.release()
    } catch {
      // Low-power mode can refuse; measuring still works.
    }
  }

  private lockImage(locked: boolean) {
    const track = this.stream?.getVideoTracks()[0]
    if (!track) return
    const session = this.session
    void setImageLock(track, locked).then((isLocked) => {
      if (session === this.session) {
        this.update({ debug: { ...this.state.debug, locked: isLocked } })
      }
    })
  }

  private loop(session: number) {
    const video = this.video!
    const next = () => {
      if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(step)
      else requestAnimationFrame(step)
    }
    const step = (now: number) => {
      if (session !== this.session) return
      this.onFrame(now)
      next()
    }
    next()
  }

  private onFrame(now: number) {
    const video = this.video!
    if (!video.videoWidth) return
    this.trackFace(video, now)

    const lost = !this.face || now - this.faceSeenAt > FACE_LOST_MS
    const gap = this.samples.length > 0 && now - this.samples[this.samples.length - 1].t > FACE_LOST_MS
    if (lost) this.face = null
    if (lost || gap) this.interrupt()

    let color: [number, number, number] | null = null
    if (this.face && this.faceSeenAt === this.detectedAt) {
      const sample = this.sampler.sample(video, this.face.forehead)
      this.usable = sample?.usable ?? 0
      if (sample && sample.usable > 0) {
        color = [sample.r, sample.g, sample.b]
        this.samples.push({ t: now, r: sample.r, g: sample.g, b: sample.b })
      }
    }
    this.trimSamples(now)
    this.drawOverlay(video)
    this.advance(now)

    if (now - this.emittedAt >= EMIT_EVERY_MS) {
      this.emittedAt = now
      const measuring = this.state.phase === 'measuring'
      this.update({
        elapsed: measuring ? durationSeconds(this.samples) : this.state.elapsed,
        hint: this.pickHint(color),
        // After a timed reading, keep its last trace on screen beside the result.
        wave: this.state.phase === 'done' ? this.state.wave : pulseWave(this.samples, WAVE_SECONDS),
        debug: { ...this.state.debug, fps: this.fps(), motion: this.motion, color },
      })
    }
  }

  private trackFace(video: HTMLVideoElement, now: number) {
    if (now - this.detectedAt < DETECT_EVERY_MS) return
    const elapsed = (now - this.detectedAt) / 1000
    this.detectedAt = now
    const landmarks = this.detector!.detectForVideo(video, now).faceLandmarks[0]
    if (!landmarks) return
    const found = locateFace(landmarks, video.videoWidth, video.videoHeight)
    if (this.face) {
      // Face widths per second, averaged over roughly the last second.
      const speed = distance(this.face.center, found.center) / found.width / elapsed
      this.motion += (Math.min(speed, 2) - this.motion) * 0.15
    } else {
      this.motion = 0
    }
    this.face = smoothFace(this.face, found)
    this.faceSeenAt = now
  }

  /** The signal broke off: a measurement can't be stitched across the gap, so start it over. */
  private interrupt() {
    if (this.samples.length === 0) return
    this.clearSignal()
    const { phase } = this.state
    if (phase === 'settling' || phase === 'measuring') {
      if (phase === 'measuring') this.restarted = true
      this.update({ phase: 'waiting', bpm: null, estimate: null, elapsed: 0 })
    }
  }

  private trimSamples(now: number) {
    const { phase, mode } = this.state
    const keep = phase === 'measuring' && mode === 'timed' ? READING_SECONDS + 5 : LIVE_WINDOW_SECONDS
    const from = this.samples.findIndex((s) => now - s.t <= keep * 1000)
    if (from > 0) this.samples.splice(0, from)
  }

  private advance(now: number) {
    const { phase, mode } = this.state
    if (phase === 'waiting' && this.face) {
      this.settleFrom = now
      // Live runs long enough for the light to change, so it keeps auto exposure.
      if (mode === 'timed') this.lockImage(true)
      this.update({ phase: 'settling' })
    } else if (phase === 'settling' && now - this.settleFrom >= SETTLE_SECONDS * 1000) {
      this.clearSignal()
      this.update({ phase: 'measuring' })
    } else if (phase === 'measuring') {
      const seconds = durationSeconds(this.samples)
      if (mode === 'timed' && seconds >= READING_SECONDS) this.finish()
      else if (seconds >= MIN_WINDOW_SECONDS && now - this.estimatedAt >= ESTIMATE_EVERY_MS) {
        this.estimatedAt = now
        this.refreshEstimate(now, mode)
      }
    }
  }

  private refreshEstimate(now: number, mode: Mode) {
    const estimate = estimatePulse(this.samples)
    if (mode === 'timed') return this.update({ estimate })
    if (estimate && estimate.quality !== 'poor') this.accepted.push({ t: now, bpm: estimate.bpm })
    this.accepted = this.accepted.filter((a) => now - a.t <= LIVE_MEMORY_MS)
    const bpm = this.accepted.length ? median(this.accepted.map((a) => a.bpm)) : null
    this.update({ estimate, bpm })
  }

  private finish() {
    const estimate = estimatePulse(this.samples)
    this.lockImage(false)
    this.update({
      phase: 'done',
      elapsed: READING_SECONDS,
      estimate,
      bpm: estimate && estimate.quality !== 'poor' ? estimate.bpm : null,
    })
  }

  private fps(): number {
    const last = this.samples.at(-1)
    if (!last) return 0
    const recent = this.samples.filter((s) => last.t - s.t <= 2000)
    const seconds = durationSeconds(recent)
    return seconds > 0 ? (recent.length - 1) / seconds : 0
  }

  private pickHint(color: [number, number, number] | null): Hint | null {
    if (!this.face) return 'no-face'
    if (this.restarted && this.state.phase !== 'measuring') return 'restarted'
    const video = this.video!
    if (this.face.width < Math.min(video.videoWidth, video.videoHeight) * 0.22) return 'too-far'
    if (color && Math.max(...color) < 70) return 'too-dark'
    if (this.usable < 0.8) return color ? 'too-bright' : 'too-dark'
    if (this.motion > 0.25) return 'moving'
    if (durationSeconds(this.samples) > 2 && this.fps() < 14) return 'low-fps'
    return null
  }

  private drawOverlay(video: HTMLVideoElement) {
    const canvas = this.overlay!
    if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth
    if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!this.face) return
    ctx.beginPath()
    for (const p of this.face.forehead) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.lineJoin = 'round'
    ctx.strokeStyle = 'rgba(20, 24, 33, 0.45)'
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2.5
    ctx.stroke()
  }

  private update(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((listener) => listener())
  }
}

function stopStream(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop())
}
