// ============================================================
// Exam camera monitor (Human library, self-hosted models): counts faces,
// follows head and eyes, spots phones and books. Everything runs on the
// student's device; only the resulting events leave it.
// ============================================================
import type { Human as HumanType, Result } from '@vladmandic/human'

export type FlagKind = 'no_face' | 'multiple_faces' | 'looking_away' | 'phone_detected' | 'book_detected'

export interface Observation {
  faces: number
  /** Radians; positive = turned to the image's right / down. */
  yaw: number
  pitch: number
  /** Iris position from the image's left to right, 0…1 (about 0.5 looking ahead). */
  eyes: number
  objects: string[]
}

let loading: Promise<HumanType> | null = null

export function loadProctor(objects: boolean): Promise<HumanType> {
  loading ??= (async () => {
    const { Human } = await import('@vladmandic/human')
    const human = new Human({
      backend: 'webgl', modelBasePath: '/vendor/human/', cacheSensitivity: 0, debug: false,
      filter: { enabled: false }, warmup: 'face',
      // Human turns this on by default, but it makes TensorFlow reuse a face
      // program for the object model, which then sees zebras instead of phones.
      flags: { WEBGL_USE_SHAPES_UNIFORMS: false },
      face: {
        enabled: true, detector: { maxDetected: 3, minConfidence: 0.4, rotation: false },
        mesh: { enabled: true }, iris: { enabled: true }, emotion: { enabled: false }, description: { enabled: false },
        antispoof: { enabled: false }, liveness: { enabled: false },
      },
      object: { enabled: objects, modelPath: 'centernet.json', minConfidence: 0.35, maxDetected: 10 },
      body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false },
    })
    await human.load()
    // Compile everything now instead of freezing the page as the exam begins.
    await human.warmup()
    return human
  })().catch(err => { loading = null; throw err })
  return loading
}

function ratio(iris: number, a: number, b: number) { return b === a ? 0.5 : (iris - a) / (b - a) }

export function observe(result: Result): Observation {
  const faces = result.face.filter(f => f.boxScore >= 0.4 || f.faceScore >= 0.5)
  const face = faces[0]
  let eyes = 0.5
  const m = face?.mesh
  if (m && m.length > 473) {
    // The library returns the iris of the image-left eye (473) mirrored within
    // the eye, hence 1 - ratio. Checked against pictures looking each way.
    eyes = (1 - ratio(m[473][0], m[33][0], m[133][0]) + ratio(m[468][0], m[362][0], m[263][0])) / 2
  }
  return {
    faces: faces.length, eyes,
    yaw: face?.rotation?.angle.yaw ?? 0, pitch: face?.rotation?.angle.pitch ?? 0,
    objects: result.object.map(o => String(o.label)),
  }
}

/** Turns noisy frame-by-frame observations into events worth reporting. */
export class Watcher {
  private since: Partial<Record<FlagKind, number>> = {}
  private last: Partial<Record<FlagKind, number>> = {}
  private base: { yaw: number; pitch: number; eyes: number }[] = []

  // How long something must last before it counts, in ms.
  static readonly HOLD: Record<FlagKind, number> = {
    no_face: 4000, multiple_faces: 1500, looking_away: 3500, phone_detected: 1500, book_detected: 3000,
  }
  static readonly REPEAT = 25_000

  /** Everyone sits differently, so "ahead" is learnt from the first frames. */
  private ahead() {
    const mid = (k: 'yaw' | 'pitch' | 'eyes') => this.base.map(b => b[k]).sort((a, b) => a - b)[this.base.length >> 1]
    return { yaw: mid('yaw'), pitch: mid('pitch'), eyes: mid('eyes') }
  }

  away(o: Observation): boolean {
    if (o.faces !== 1) return false
    if (this.base.length < 8) {
      if (Math.abs(o.yaw) < 0.5) this.base.push(o)
      return false
    }
    const c = this.ahead()
    // Looking down at the keyboard is normal, so down is judged leniently.
    return Math.abs(o.yaw - c.yaw) > 0.35 || Math.abs(o.pitch - c.pitch) > 0.55 || Math.abs(o.eyes - c.eyes) > 0.15
  }

  next(o: Observation, at: number): FlagKind[] {
    const now: Record<FlagKind, boolean> = {
      no_face: o.faces === 0,
      multiple_faces: o.faces > 1,
      looking_away: this.away(o),
      phone_detected: o.objects.includes('cell phone'),
      book_detected: o.objects.includes('book'),
    }
    const out: FlagKind[] = []
    for (const kind of Object.keys(now) as FlagKind[]) {
      if (!now[kind]) { delete this.since[kind]; continue }
      const from = this.since[kind] ??= at
      if (at - from >= Watcher.HOLD[kind] && at - (this.last[kind] ?? -Infinity) >= Watcher.REPEAT) {
        this.last[kind] = at
        out.push(kind)
      }
    }
    return out
  }
}
