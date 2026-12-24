// ============================================================
// Face recognition in the browser (face-api, self-hosted models).
// A face becomes 128 numbers here; matching happens on the server.
// ============================================================
type FaceApi = typeof import('@vladmandic/face-api')

let loading: Promise<FaceApi> | null = null

export function loadFaceId(): Promise<FaceApi> {
  loading ??= (async () => {
    const faceapi = await import('@vladmandic/face-api')
    const tf = faceapi.tf as any
    // Reuses GPU programs between layers: the first scan starts ~4x sooner.
    tf.env().set('WEBGL_USE_SHAPES_UNIFORMS', true)
    try { await tf.setBackend('webgl') } catch { /* falls back below */ }
    await tf.ready()
    const base = '/vendor/face'
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(base),
      faceapi.nets.faceLandmark68Net.loadFromUri(base),
      faceapi.nets.faceRecognitionNet.loadFromUri(base),
    ])
    // The first run compiles GPU programs for several seconds. Do it here, as
    // part of loading, so it never counts against the time to follow a prompt.
    const blank = document.createElement('canvas')
    blank.width = 640; blank.height = 480
    blank.getContext('2d')!.fillRect(0, 0, 640, 480)
    await faceapi.nets.ssdMobilenetv1.locateFaces(blank)
    await faceapi.nets.faceLandmark68Net.detectLandmarks(blank)
    await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(blank)
    return faceapi
  })().catch(err => { loading = null; throw err })
  return loading
}

export interface FaceReading {
  count: number
  descriptor?: number[]
  /** Face width as a share of the frame. */
  size: number
  /** -1 (nose fully to the image's left) … 0 (facing the camera) … 1. */
  turn: number
  /** Mouth opening relative to the face. */
  mouth: number
  centred: boolean
}

type Source = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement

export async function readFace(source: Source): Promise<FaceReading> {
  const faceapi = await loadFaceId()
  const w = 'videoWidth' in source ? source.videoWidth : source.width
  const h = 'videoHeight' in source ? source.videoHeight : source.height
  const all = await faceapi
    .detectAllFaces(source, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 4 }))
    .withFaceLandmarks()
    .withFaceDescriptors()
  if (!all.length) return { count: 0, size: 0, turn: 0, mouth: 0, centred: false }
  const face = all.reduce((a, b) => (b.detection.box.area > a.detection.box.area ? b : a))
  const box = face.detection.box
  const p = face.landmarks.positions
  const left = p[0].x, right = p[16].x
  const middle = { x: (box.x + box.width / 2) / w, y: (box.y + box.height / 2) / h }
  return {
    count: all.length,
    descriptor: Array.from(face.descriptor),
    size: box.width / w,
    turn: right > left ? 2 * (p[30].x - left) / (right - left) - 1 : 0,
    mouth: (p[66].y - p[62].y) / box.height,
    centred: Math.abs(middle.x - 0.5) < 0.25 && Math.abs(middle.y - 0.5) < 0.3,
  }
}

export function faceDistance(a: number[], b: number[]): number {
  return Math.sqrt(a.reduce((sum, x, i) => sum + (x - b[i]) ** 2, 0))
}
