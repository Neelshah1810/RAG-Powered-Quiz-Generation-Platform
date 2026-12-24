// Plain code box with sample tests. Used by students in the exam.
import { useEffect, useRef, useState } from 'react'
import { CodeRunner } from '@/lib/codeRunner'
import type { CaseResult } from '@/lib/codeRunner'
import { Play } from 'lucide-react'

export function CodeArea({ value, onChange, rows = 16, label }: { value: string; onChange: (v: string) => void; rows?: number; label: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    const insert = (text: string) => {
      e.preventDefault()
      // execCommand keeps the browser's own undo history.
      if (!document.execCommand('insertText', false, text)) { el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end'); onChange(el.value) }
    }
    if (e.key === 'Tab' && !e.shiftKey) insert('    ')
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      const line = el.value.slice(0, el.selectionStart).split('\n').pop() || ''
      insert('\n' + (line.match(/^\s*/)?.[0] || '') + (/[:{]\s*$/.test(line) ? '    ' : ''))
    }
  }
  return (
    <textarea ref={ref} className="input code-area" aria-label={label} rows={rows} value={value} onChange={e => onChange(e.target.value)} onKeyDown={onKey}
      spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" wrap="off" />
  )
}

export default function CodeEditor({ language, value, onChange, tests, hidden = 0 }: {
  language: 'python' | 'javascript'; value: string; onChange: (v: string) => void; tests: { input: string; expected: string }[]; hidden?: number
}) {
  const runner = useRef<CodeRunner | null>(null)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<CaseResult[] | null>(null)
  const [error, setError] = useState('')
  const [input, setInput] = useState('')
  const [own, setOwn] = useState<{ output: string; error?: string } | null>(null)
  useEffect(() => () => runner.current?.dispose(), [])

  const go = async (work: (r: CodeRunner) => Promise<void>) => {
    setBusy(true); setError('')
    try { await work(runner.current ??= new CodeRunner()) } catch (err) {
      setError((err as Error).message === 'timeout' ? 'The code runner took too long to load. Try again.' : (err as Error).message)
    }
    setBusy(false)
  }
  return (
    <div className="code-box">
      <div className="text-muted text-small">
        {language === 'python' ? 'Python: read with input(), answer with print().' : 'JavaScript: read each line with input(), answer with console.log().'}
      </div>
      <CodeArea label="Your code" value={value} onChange={v => { onChange(v); setResults(null) }} />
      <div className="row-badges">
        {tests.length > 0 && <button className="btn btn-secondary btn-sm" disabled={busy || !value.trim()} onClick={() => go(async r => setResults(await r.test(language, value, tests)))}><Play size={14} /> {busy ? 'Running…' : 'Run sample tests'}</button>}
        {hidden > 0 && <span className="text-muted text-small">{hidden} more {hidden === 1 ? 'test runs' : 'tests run'} when it is marked.</span>}
      </div>
      {error && <p className="error-text">{error}</p>}
      {tests.map((t, i) => (
        <div key={i} className={`test-case ${results ? (results[i].passed ? 'pass' : 'fail') : ''}`}>
          <strong>Sample {i + 1}{results && (results[i].passed ? ': passed' : ': not passed')}</strong>
          <div className="test-io"><div><span>Input</span><pre>{t.input || '(none)'}</pre></div><div><span>Expected</span><pre>{t.expected}</pre></div>
            {results && !results[i].passed && <div><span>{results[i].error ? 'Error' : 'Your output'}</span><pre>{results[i].error || results[i].output || '(nothing printed)'}</pre></div>}</div>
        </div>
      ))}
      <details>
        <summary>Try your own input</summary>
        <textarea className="input" rows={3} value={input} onChange={e => setInput(e.target.value)} aria-label="Your own input" />
        <button className="btn btn-ghost btn-sm" disabled={busy || !value.trim()} onClick={() => go(async r => setOwn(await r.run(language, value, input)))}><Play size={14} /> Run</button>
        {own && <pre className="code-view">{own.error || own.output || '(nothing printed)'}</pre>}
      </details>
    </div>
  )
}
