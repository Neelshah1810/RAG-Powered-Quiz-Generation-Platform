// Runs student code away from the page. Python uses Pyodide served from our
// own site. Network access is removed before any student code runs, and the
// page kills this worker if a run takes too long.
interface Job { id: number; language: 'python' | 'javascript'; code: string; input: string }

const scope = self as any
const LIMIT = 20_000
let python: Promise<any> | null = null
let sealed = false

function seal() {
  if (sealed) return
  sealed = true
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'indexedDB', 'caches', 'importScripts', 'BroadcastChannel', 'Worker', 'WebTransport']) {
    try { Object.defineProperty(scope, name, { value: undefined, configurable: false, writable: false }) } catch { /* not present */ }
  }
}

function loadPython() {
  python ??= (async () => {
    const base = `${scope.location.origin}/vendor/pyodide/`
    const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide.mjs`)
    return loadPyodide({ indexURL: base })
  })()
  return python
}

function reader(input: string) {
  const lines = input.replace(/\r/g, '').replace(/\n$/, '').split('\n')
  let i = 0
  return () => (input !== '' && i < lines.length ? lines[i++] : undefined)
}

async function run({ language, code, input }: Job): Promise<string> {
  let out = ''
  const write = (s: string) => {
    if (out.length > LIMIT) throw new Error('Too much output')
    out += s
  }
  const next = reader(input)
  if (language === 'python') {
    const py = await loadPython()
    seal()
    py.setStdin({ stdin: () => { const l = next(); return l === undefined ? undefined : `${l}\n` } })
    py.setStdout({ batched: (s: string) => write(`${s}\n`) })
    py.setStderr({ batched: () => {} })
    const globals = py.toPy({ __name__: '__main__' })
    try {
      await py.runPythonAsync(code, { globals })
      py.runPython('import sys; sys.stdout.flush()')
    } finally { globals.destroy() }
  } else {
    seal()
    const show = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v))
    const log = (...a: unknown[]) => write(`${a.map(show).join(' ')}\n`)
    await new Function('console', 'input', `"use strict"; return (async () => {\n${code}\n})()`)(
      { log, info: log, warn: log, error: log }, () => next() ?? null)
  }
  return out
}

self.onmessage = async (e: MessageEvent<Job | { warm: true }>) => {
  if ('warm' in e.data) { await loadPython().catch(() => { python = null }); self.postMessage({ ready: true }); return }
  const { id } = e.data
  try {
    self.postMessage({ id, output: await run(e.data) })
  } catch (err: any) {
    // Python tracebacks: the last lines are what a student needs.
    const text = String(err?.message || err).trim().split('\n').slice(-4).join('\n')
    self.postMessage({ id, output: '', error: text })
  }
}
