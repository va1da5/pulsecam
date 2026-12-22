import { FaceLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'

export interface Point {
  x: number
  y: number
}

export interface Face {
  /** Forehead outline in video pixels. */
  forehead: Point[]
  center: Point
  width: number
}

export interface ForeheadColor {
  r: number
  g: number
  b: number
  /** Share of forehead pixels that were neither clipped nor nearly black. */
  usable: number
}

// Face-mesh columns across the forehead: hairline row, middle row, top edge of the brows.
const HAIRLINE = [67, 109, 10, 338, 297]
const MIDDLE = [69, 108, 151, 337, 299]
const BROWS = [105, 107, 9, 336, 334]
const CHEEK_LEFT = 234
const CHEEK_RIGHT = 454

const MAX_SAMPLE_WIDTH = 200

export async function loadFaceLandmarker(): Promise<FaceLandmarker> {
  const base = import.meta.env.BASE_URL
  const files = {
    wasmLoaderPath: `${base}mediapipe/vision_wasm_internal.js`,
    wasmBinaryPath: `${base}mediapipe/vision_wasm_internal.wasm`,
  }
  const create = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${base}models/face_landmarker.task`, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
    })
  try {
    return await create('GPU')
  } catch {
    return create('CPU')
  }
}

export function locateFace(landmarks: NormalizedLandmark[], width: number, height: number): Face {
  const at = (i: number): Point => ({ x: landmarks[i].x * width, y: landmarks[i].y * height })
  // Stay clear of the hair above and the eyebrows below; both move and carry no pulse.
  const top = HAIRLINE.map((id, i) => mix(at(id), at(MIDDLE[i]), 0.35))
  const bottom = MIDDLE.map((id, i) => mix(at(id), at(BROWS[i]), 0.5))
  const left = at(CHEEK_LEFT)
  const right = at(CHEEK_RIGHT)
  return {
    forehead: [...top, ...bottom.reverse()],
    center: mix(left, right, 0.5),
    width: Math.hypot(right.x - left.x, right.y - left.y),
  }
}

/** Damps landmark jitter, which would otherwise leak into the colour signal. */
export function smoothFace(previous: Face | null, next: Face): Face {
  if (!previous || distance(previous.center, next.center) > next.width * 0.15) return next
  const k = 0.4
  return {
    forehead: next.forehead.map((p, i) => mix(previous.forehead[i], p, k)),
    center: mix(previous.center, next.center, k),
    width: previous.width + (next.width - previous.width) * k,
  }
}

export class ForeheadSampler {
  private canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!

  sample(video: HTMLVideoElement, polygon: Point[]): ForeheadColor | null {
    const xs = polygon.map((p) => p.x)
    const ys = polygon.map((p) => p.y)
    const x0 = Math.max(0, Math.floor(Math.min(...xs)))
    const y0 = Math.max(0, Math.floor(Math.min(...ys)))
    const w = Math.min(video.videoWidth, Math.ceil(Math.max(...xs))) - x0
    const h = Math.min(video.videoHeight, Math.ceil(Math.max(...ys))) - y0
    if (w < 8 || h < 4) return null

    const scale = Math.min(1, MAX_SAMPLE_WIDTH / w)
    const cw = Math.max(1, Math.round(w * scale))
    const ch = Math.max(1, Math.round(h * scale))
    if (this.canvas.width < cw) this.canvas.width = cw
    if (this.canvas.height < ch) this.canvas.height = ch
    this.ctx.drawImage(video, x0, y0, w, h, 0, 0, cw, ch)
    const { data } = this.ctx.getImageData(0, 0, cw, ch)

    const local = polygon.map((p) => ({ x: ((p.x - x0) * cw) / w, y: ((p.y - y0) * ch) / h }))
    let r = 0
    let g = 0
    let b = 0
    let used = 0
    let inside = 0
    for (let y = 0; y < ch; y++) {
      const [from, to] = rowSpan(local, y + 0.5)
      for (let x = Math.max(0, Math.ceil(from)); x < Math.min(cw, to); x++) {
        inside++
        const i = (y * cw + x) * 4
        const max = Math.max(data[i], data[i + 1], data[i + 2])
        if (max >= 252 || max < 25) continue
        r += data[i]
        g += data[i + 1]
        b += data[i + 2]
        used++
      }
    }
    if (used < 30) return inside ? { r: 0, g: 0, b: 0, usable: 0 } : null
    return { r: r / used, g: g / used, b: b / used, usable: used / inside }
  }
}

/** Horizontal extent of the outline at height y; the forehead outline is close to convex. */
function rowSpan(polygon: Point[], y: number): [number, number] {
  let from = Infinity
  let to = -Infinity
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]
    if (a.y <= y === b.y <= y) return
    const x = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)
    from = Math.min(from, x)
    to = Math.max(to, x)
  })
  return [from, to]
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function mix(a: Point, b: Point, k: number): Point {
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
}
