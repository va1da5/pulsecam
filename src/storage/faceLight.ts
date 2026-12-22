const KEY = 'face-light'

export function loadFaceLight(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on'
  } catch {
    return false
  }
}

export function storeFaceLight(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // Only a preference: it still applies until the app closes.
  }
}
