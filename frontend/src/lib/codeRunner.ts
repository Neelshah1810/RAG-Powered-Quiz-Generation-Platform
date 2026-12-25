// Runs code against test cases in a worker, with a time limit per test.
export type CodeLanguage = 'python' | 'javascript'
export interface CodeCase { input: string; expected: string; hidden?: boolean }
export interface CaseResult { passed: boolean; output: string; error?: string }

const LOAD_MS = 60_000
const RUN_MS = 5_000

const tidy = (s: string) => s.replace(/\r/g, '').split('\n').map(l => l.trimEnd()).join('\n').trimEnd()

export class CodeRunner {
  private worker: Worker | null = null
  private ready = false
  private id = 0

  private start() {
    this.worker ??= new Worker(new URL('./codeWorker.ts', import.meta.url), { type: 'module' })
    return this.worker
  }

  dispose() { this.worker?.terminate(); this.worker = null; this.ready = false }

  private ask(message: object, ms: number, match: (d: any) => boolean): Promise<any> {
    const worker = this.start()
    return new Promise((resolve, reject) => {
      const stop = () => { clearTimeout(timer); worker.removeEventListener('message', on); worker.removeEventListener('error', fail) }
      const on = (e: MessageEvent) => { if (match(e.data)) { stop(); resolve(e.data) } }
      const fail = () => { stop(); this.dispose(); reject(new Error('The code runner could not start. Reload and try again.')) }
      const timer = setTimeout(() => { stop(); this.dispose(); reject(new Error('timeout')) }, ms)
      worker.addEventListener('message', on)
      worker.addEventListener('error', fail)
      worker.postMessage(message)
    })
  }

  async run(language: CodeLanguage, code: string, input: string): Promise<{ output: string; error?: string }> {
    if (language === 'python' && !this.ready) {
      await this.ask({ warm: true }, LOAD_MS, d => d.ready)
      this.ready = true
    }
    const id = ++this.id
    try {
      return await this.ask({ id, language, code, input }, RUN_MS, d => d.id === id)
    } catch (err) {
      if ((err as Error).message === 'timeout') return { output: '', error: `Stopped after ${RUN_MS / 1000} seconds. Check for an endless loop.` }
      throw err
    }
  }

  async test(language: CodeLanguage, code: string, cases: CodeCase[]): Promise<CaseResult[]> {
    const results: CaseResult[] = []
    for (const c of cases) {
      const r = await this.run(language, code, c.input)
      results.push({ passed: !r.error && tidy(r.output) === tidy(c.expected), output: r.output, error: r.error })
    }
    return results
  }
}
