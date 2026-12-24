// ============================================================
// Live face scan: face the camera, do two random movements, face it again.
// Used to register a face, to check in, and to enter an exam.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { openCamera, snapshot, stopCamera } from '@/lib/camera'
import { faceDistance, loadFaceId, readFace } from '@/lib/faceId'
import type { FaceReading } from '@/lib/faceId'
import { Camera, CheckCircle2, RefreshCw } from 'lucide-react'

export interface FaceScan { descriptors: number[][]; photo?: string }

type Move = 'left' | 'right' | 'mouth'
const MOVE_TEXT: Record<Move, string> = {
  left: 'Turn your head to your left', right: 'Turn your head to your right', mouth: 'Open your mouth wide',
}
const STEP_LIMIT_MS = 25_000

function pickMoves(): Move[] {
  const moves: Move[] = ['left', 'right', 'mouth']
  for (let i = moves.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1)
    ;[moves[i], moves[j]] = [moves[j], moves[i]]
  }
  return moves.slice(0, 2)
}

/** Your left is the image's right, since the camera faces you. */
function didMove(move: Move, r: FaceReading, rest: FaceReading): boolean {
  if (move === 'mouth') return r.mouth > Math.max(0.1, rest.mouth + 0.07)
  return move === 'left' ? r.turn - rest.turn > 0.28 : r.turn - rest.turn < -0.28
}

export default function FaceScanner({ samples = 3, onDone, onCancel }: {
  samples?: number
  onDone: (scan: FaceScan) => void
  onCancel?: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [message, setMessage] = useState('Starting the camera…')
  const [hint, setHint] = useState('')
  const [progress, setProgress] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
  const [run, setRun] = useState(0)
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone })

  const scan = useCallback(async (alive: () => boolean, keep: (s: MediaStream) => void) => {
    const stream = await openCamera()
    if (!alive()) { stopCamera(stream); return }
    keep(stream)
    const el = video.current!
    el.srcObject = stream
    await el.play().catch(() => {})
    setMessage('Loading face check…')
    setHint('The first time can take a few seconds.')
    await loadFaceId().catch(() => { throw new Error('The face check could not load. Check your connection and try again.') })

    setHint('')
    const moves = pickMoves()
    const total = moves.length + 2
    let last: number[] | undefined

    // Watch frames until `accept` is satisfied; the face must stay the same.
    const step = async (text: string, n: number, accept: (r: FaceReading) => boolean) => {
      setMessage(text)
      const until = performance.now() + STEP_LIMIT_MS
      while (alive()) {
        const r = await readFace(el)
        if (!alive()) return
        if (r.count === 0) setHint('No face found. Look at the camera in good light.')
        else if (r.count > 1) setHint('Only you should be in the picture.')
        else if (r.size < 0.2) setHint('Move closer.')
        else if (!r.centred) setHint('Move to the middle.')
        else if (last && faceDistance(last, r.descriptor!) > 0.75) throw new Error('The face changed during the scan. Start again.')
        else {
          setHint('')
          if (accept(r)) { setProgress(n / total); return }
        }
        if (performance.now() > until) throw new Error('That took too long. Find better light, face the camera and try again.')
        await new Promise(res => setTimeout(res, 120))
      }
    }

    const descriptors: number[][] = []
    let rest: FaceReading | undefined
    let photo: string | undefined
    const facing = (r: FaceReading) => Math.abs(r.turn) < 0.2 && r.mouth < 0.08
    await step('Look straight at the camera', 1, r => {
      if (!facing(r)) { setHint('Look straight ahead, mouth closed.'); return false }
      if (descriptors.length && faceDistance(descriptors[0], r.descriptor!) > 0.45) { descriptors.length = 0; return false }
      // A slow camera can show the same frame twice; the server would take that for a replayed scan.
      if (descriptors.some(d => faceDistance(d, r.descriptor!) < 0.001)) return false
      descriptors.push(r.descriptor!)
      setProgress(descriptors.length / samples / total)
      if (descriptors.length < samples) return false
      rest = r
      last = r.descriptor
      photo = snapshot(el, 320, 0.75)
      return true
    })
    if (!alive()) return
    for (const [i, move] of moves.entries()) {
      await step(MOVE_TEXT[move], i + 2, r => didMove(move, r, rest!))
      if (!alive()) return
    }
    // Same person after the movements as before them.
    await step('Look straight at the camera again', total, r => facing(r) && faceDistance(descriptors[0], r.descriptor!) < 0.5)
    if (!alive()) return
    setMessage('Done')
    setFinished(true)
    stopCamera(stream)
    done.current({ descriptors, photo })
  }, [samples])

  useEffect(() => {
    let live = true
    let stream: MediaStream | null = null
    scan(() => live, s => { stream = s }).catch(err => {
      stopCamera(stream)
      if (live) setFailed(err instanceof Error ? err.message : 'The scan failed. Try again.')
    })
    return () => { live = false; stopCamera(stream) }
  }, [scan, run])

  const retry = () => { setFailed(null); setHint(''); setProgress(0); setFinished(false); setMessage('Starting the camera…'); setRun(n => n + 1) }

  return (
    <div className="face-scan">
      <div className={`face-frame ${finished ? 'ok' : ''}`}>
        <video ref={video} muted playsInline />
        <svg className="face-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="48" /><circle className="bar" cx="50" cy="50" r="48" pathLength={1} strokeDasharray={`${progress} 1`} />
        </svg>
        {failed && <div className="face-cover"><Camera size={36} /></div>}
        {finished && <div className="face-cover ok"><CheckCircle2 size={48} /></div>}
      </div>
      <div className="face-text" role="status" aria-live="polite">
        <strong>{failed ? 'Scan not completed' : message}</strong>
        <span className="text-muted">{failed || hint || ' '}</span>
      </div>
      <div className="flex-center gap-8">
        {failed && <button className="btn btn-primary" onClick={retry}><RefreshCw size={16} /> Try again</button>}
        {onCancel && !finished && <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  )
}
