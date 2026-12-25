// Camera and position helpers shared by attendance and exams.

export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera. Try a recent Chrome, Edge or Safari.')
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
    })
  } catch (err) {
    const name = (err as DOMException)?.name
    if (name === 'NotAllowedError') throw new Error('Camera access is blocked. Allow the camera for this site in your browser, then try again.')
    if (name === 'NotFoundError') throw new Error('No camera was found on this device.')
    if (name === 'NotReadableError') throw new Error('The camera is being used by another app. Close it and try again.')
    throw new Error('The camera could not be started.')
  }
}

export function stopCamera(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach(t => t.stop())
}

/** A small JPEG of the current frame, as a data URL. */
export function snapshot(video: HTMLVideoElement, width = 240, quality = 0.6): string | undefined {
  if (!video.videoWidth) return undefined
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round(width * video.videoHeight / video.videoWidth)
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', quality)
}

export interface Position { latitude: number; longitude: number; accuracy_m: number }

/**
 * The best position the device can give within a few seconds. The first fix is
 * often a rough one from the network, so keep listening until it is precise.
 */
export function bestPosition(waitMs = 9000): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This device cannot share its location.')); return }
    let best: Position | null = null
    let failure = 'Your location could not be found. Turn on location services and try again.'
    let done = false
    const finish = () => {
      if (done) return
      done = true
      navigator.geolocation.clearWatch(watch)
      clearTimeout(timer)
      if (best) resolve(best)
      else reject(new Error(failure))
    }
    const timer = setTimeout(finish, waitMs + 6000)
    let settle: ReturnType<typeof setTimeout> | undefined
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (!best || coords.accuracy < best.accuracy_m) {
          best = { latitude: coords.latitude, longitude: coords.longitude, accuracy_m: coords.accuracy }
        }
        if (best.accuracy_m <= 25) finish()
        else settle ??= setTimeout(finish, waitMs)
      },
      err => {
        if (err.code === err.PERMISSION_DENIED) {
          failure = 'Location access is blocked. Allow location for this site in your browser, then try again.'
          finish()
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: waitMs },
    )
  })
}

/** Stable per-browser id, so two students checking in on one phone is noticed. */
export function deviceId(): string {
  const key = 'academix:device'
  try {
    let id = localStorage.getItem(key)
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(key, id) }
    return id
  } catch { return '' }
}
