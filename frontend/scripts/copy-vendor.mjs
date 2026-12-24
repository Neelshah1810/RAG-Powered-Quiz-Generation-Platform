// Copies the AI models and the Python runtime from node_modules into
// public/vendor, so the site serves them itself (no CDN during an exam).
// Runs before `dev` and `build`; public/vendor is not committed.
import { cpSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sets = {
  face: ['@vladmandic/face-api/model', ['ssd_mobilenetv1_model', 'face_landmark_68_model', 'face_recognition_model']
    .flatMap(n => [`${n}.bin`, `${n}-weights_manifest.json`])],
  human: ['@vladmandic/human/models', ['blazeface', 'facemesh', 'iris', 'centernet'].flatMap(n => [`${n}.bin`, `${n}.json`])],
  pyodide: ['pyodide', ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']],
}
for (const [folder, [pkg, files]] of Object.entries(sets)) {
  const to = join(root, 'public/vendor', folder)
  mkdirSync(to, { recursive: true })
  for (const f of files) {
    const from = join(root, 'node_modules', pkg, f)
    if (!existsSync(from)) throw new Error(`Missing ${from}. Run npm install.`)
    cpSync(from, join(to, f))
  }
}
