export type Facing = 'user' | 'environment'

export async function openCamera(facing: Facing): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('The camera only works over HTTPS. Open this page with an https:// address.')
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30 },
      },
    })
  } catch (error) {
    throw new Error(describe(error), { cause: error })
  }
}

function describe(error: unknown): string {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError':
      return 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.'
    case 'NotFoundError':
      return 'No camera was found on this device.'
    case 'NotReadableError':
      return 'Another app is using the camera. Close it and try again.'
    default:
      return 'The camera could not start. Try again.'
  }
}

// Image-capture controls exist in Chrome on Android but not in the standard DOM types.
interface ImageControls {
  exposureMode?: string
  exposureTime?: number
  iso?: number
  whiteBalanceMode?: string
  colorTemperature?: number
}

/**
 * Auto exposure and white balance fight the very colour changes we measure.
 * Freezes them at their current values where supported (not in Safari).
 */
export async function setImageLock(track: MediaStreamTrack, locked: boolean): Promise<boolean> {
  const capabilities = (track.getCapabilities?.() ?? {}) as Record<string, unknown>
  const supports = (key: string, mode: string) =>
    Array.isArray(capabilities[key]) && capabilities[key].includes(mode)
  const mode = locked ? 'manual' : 'continuous'
  const now = track.getSettings() as ImageControls
  const wanted: ImageControls[] = []

  // Without a known exposure time, "manual" may jump to an arbitrary brightness.
  if (supports('exposureMode', mode) && (!locked || now.exposureTime)) {
    wanted.push({
      exposureMode: mode,
      ...(locked && { exposureTime: now.exposureTime, ...(now.iso && { iso: now.iso }) }),
    })
  }
  if (supports('whiteBalanceMode', mode) && (!locked || now.colorTemperature)) {
    wanted.push({
      whiteBalanceMode: mode,
      ...(locked && { colorTemperature: now.colorTemperature }),
    })
  }
  if (!wanted.length) return false
  try {
    await track.applyConstraints({ advanced: wanted as MediaTrackConstraintSet[] })
    return locked
  } catch {
    return false
  }
}
