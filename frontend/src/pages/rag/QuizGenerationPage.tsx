import { Fragment, useEffect, useMemo, useRef, useState, createRef } from 'react'
import type { KeyboardEvent } from 'react'
import api, { apiErrorMessage, cachedGet } from '@/lib/api'
import type { Course, GeneratedSet, GeneratedQuestion, BlueprintLookup } from '@/lib/types'
import { formatSourceText } from '@/lib/types'
import { format } from 'date-fns'
import {
  Sparkles, Send, BookOpen, ChevronDown, ChevronUp, RotateCcw,
  CheckCircle, XCircle, MessageSquare, Copy, User, HelpCircle, Plus, Book, Share2, Maximize2,
  History, X, Eye, Trophy, Clock, Loader2
} from 'lucide-react'
import toast from 'react-hot-toast'
import MarkdownRenderer from '@/components/common/MarkdownRenderer'
import MindmapView, { type MindmapNode, type MindmapViewHandle } from '@/components/common/MindmapView'

type ChatRole = 'user' | 'assistant' | 'system'

type ChatMessage =
  | { id: string; role: ChatRole; kind: 'text'; text: string; sources?: Array<Record<string, unknown> | string>; styleMeta?: Record<string, unknown> | null }
  | { id: string; role: 'assistant'; kind: 'quiz_form'; examType?: 'internal' | 'external' | ''; styleAware?: boolean; topics?: string }
  | { id: string; role: 'assistant'; kind: 'mindmap_form' }
  | { id: string; role: 'assistant'; kind: 'quiz'; set: GeneratedSet; attemptId: string | null; reviewedAt?: string }
  | { id: string; role: 'assistant'; kind: 'score'; score: number; autoTotal: number; written: number }
  | { id: string; role: 'assistant'; kind: 'mindmap'; tree: MindmapNode; title?: string; documentName: string }
  | { id: string; role: 'assistant'; kind: 'typing' }

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

// Question types the server marks automatically; the rest are self-checked.
const AUTO_MARKED = new Set(['mcq', 'true_false', 'fill_blank'])

interface QuizHistoryAttempt {
  id: string
  submitted_at: string | null
  score: number | null
  auto_graded_marks: number | null
  total_marks: number | null
}

interface QuizHistoryItem {
  id: string
  course_id: string
  course_name?: string | null
  course_code?: string | null
  quiz_kind: 'normal' | 'internal' | 'external'
  follows_paper_style: boolean
  topic_tags: string[]
  prompt?: string | null
  difficulty?: string | null
  total_questions: number
  total_marks?: number | null
  created_at: string
  attempt_count: number
  best_attempt_id?: string | null
  attempts: QuizHistoryAttempt[]
}

function historyTitle(item: QuizHistoryItem): string {
  const kind = item.follows_paper_style
    ? `${item.quiz_kind === 'internal' ? 'Internal' : 'External'} paper`
    : 'Practice quiz'
  const topic = item.topic_tags.filter(Boolean).join(', ')
  return topic ? `${kind} · ${topic}` : kind
}

function attemptScore(a: QuizHistoryAttempt): { label: string; pct: number | null } {
  if (!a.auto_graded_marks) return { label: 'Self-check', pct: null }
  const score = a.score ?? 0
  const pct = Math.round((score / a.auto_graded_marks) * 100)
  return { label: `${score} / ${a.auto_graded_marks}`, pct }
}

const formatWhen = (iso?: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, h:mm a") : '—')

function isMcqCorrect(opt: string, correctAnswer: string): boolean {
  const ans = (correctAnswer || '').trim().toLowerCase()
  const option = (opt || '').trim().toLowerCase()
  if (!ans || !option) return false
  if (/^[a-d]$/.test(ans)) {
    return option.startsWith(`${ans})`) || option.startsWith(`${ans}.`) || option.startsWith(`${ans} `)
  }
  return option === ans || option.includes(ans)
}

export default function QuizGenerationPage() {
  const [courses, setCourses] = useState<Course[]>([])
  const [activeCourseId, setActiveCourseId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)

  // Quiz form state
  const [formCourse, setFormCourse] = useState('')
  const [topicInput, setTopicInput] = useState('')
  const [difficulty, setDifficulty] = useState('medium')
  const [questionCount, setQuestionCount] = useState(5)
  const [questionTypes, setQuestionTypes] = useState<string[]>(['mcq', 'short_answer'])
  const [examType, setExamType] = useState<'internal' | 'external' | ''>('')
  const [styleAware, setStyleAware] = useState(false)
  const [generating, setGenerating] = useState(false)
  // Paper pattern for the chosen course + Internal/External (null = none saved)
  const [paperLookup, setPaperLookup] = useState<BlueprintLookup | null>(null)
  const [paperLoading, setPaperLoading] = useState(false)

  // Quiz attempt states
  // Answers per quiz message (the same quiz can appear twice when retaken).
  const [answers, setAnswers] = useState<Record<string, Record<string, string>>>({})
  const getAnswer = (msgId: string, qid: string) => answers[msgId]?.[qid]
  const setAnswer = (msgId: string, qid: string, value: string) =>
    setAnswers(prev => ({ ...prev, [msgId]: { ...(prev[msgId] || {}), [qid]: value } }))

  // Quiz history panel
  const [showHistory, setShowHistory] = useState(false)
  const [history, setHistory] = useState<QuizHistoryItem[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyBusyId, setHistoryBusyId] = useState<string | null>(null)
  const [submittedSets, setSubmittedSets] = useState<Record<string, boolean>>({})
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({})
  const [attemptByMsg, setAttemptByMsg] = useState<Record<string, string | null>>({})

  // Mind map state
  const [mindmapDocs, setMindmapDocs] = useState<{id: string, file_name: string}[]>([])
  const [selectedDocId, setSelectedDocId] = useState('')
  const [mindmapTopic, setMindmapTopic] = useState('')

  // Refs for mindmap fullscreen — keyed by message id
  const mindmapRefs = useRef<Record<string, React.RefObject<MindmapViewHandle | null>>>({})

  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const activeCourse = useMemo(
    () => courses.find(c => c.id === (activeCourseId || formCourse)),
    [courses, activeCourseId, formCourse],
  )

  useEffect(() => {
    cachedGet('/courses/').then(r => {
      const list: Course[] = Array.isArray(r.data) ? r.data : []
      setCourses(list)
      if (list.length > 0) {
        setActiveCourseId(list[0].id)
        setFormCourse(list[0].id)
      }
    }).catch(() => {})

    setMessages([{
      id: uid(),
      role: 'assistant',
      kind: 'text',
      text:
        "Hi! I'm your **Academix RAG AI Tutor**. Ask me anything about your course material, like **\"explain merge sort\"**, **\"solve step by step\"**, or say **\"generate a quiz\"** to test your knowledge!",
    }])
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, generating])

  // Preview the paper pattern an Internal/External quiz will follow.
  const paperCourseId = formCourse || activeCourseId
  useEffect(() => {
    if (!styleAware || !examType || !paperCourseId) { setPaperLookup(null); return }
    let cancelled = false
    setPaperLoading(true)
    api.get(`/rag/blueprint/${paperCourseId}/${examType}`)
      .then(r => { if (!cancelled) setPaperLookup(r.data) })
      .catch(() => { if (!cancelled) setPaperLookup(null) })
      .finally(() => { if (!cancelled) setPaperLoading(false) })
    return () => { cancelled = true }
  }, [styleAware, examType, paperCourseId])

  const followsPaper = Boolean(styleAware && examType && paperLookup?.exists)

  const push = (msg: ChatMessage) => setMessages(prev => [...prev, msg])
  const replaceTyping = (msg: ChatMessage) =>
    setMessages(prev => [...prev.filter(m => m.kind !== 'typing'), msg])

  const openQuizForm = (opts?: {
    examType?: 'internal' | 'external' | ''
    styleAware?: boolean
    topics?: string[]
  }) => {
    if (opts?.examType) setExamType(opts.examType)
    if (opts?.styleAware != null) setStyleAware(opts.styleAware)
    if (opts?.topics?.length) setTopicInput(opts.topics.join(', '))
    push({
      id: uid(),
      role: 'assistant',
      kind: 'quiz_form',
      examType: opts?.examType || '',
      styleAware: opts?.styleAware,
      topics: opts?.topics?.join(', '),
    })
  }

  const openMindMapForm = async () => {
    const selectedCourseId = activeCourseId || formCourse || (courses.length > 0 ? courses[0].id : '')
    if (!selectedCourseId) {
      toast.error('Please select a course first from the top bar.')
      return
    }
    
    setFormCourse(selectedCourseId)
    setBusy(true)
    push({ id: uid(), role: 'assistant', kind: 'typing' })
    
    try {
      const { data } = await api.get(`/rag/mindmap/documents/${selectedCourseId}`)
      if (!data || data.length === 0) {
        replaceTyping({
          id: uid(),
          role: 'assistant',
          kind: 'text',
          text: 'There are no indexed documents available in this course to generate a mind map. Please upload some notes first.',
        })
      } else {
        setMindmapDocs(data)
        if (data.length > 0) setSelectedDocId(data[0].id)
        setMindmapTopic('')
        replaceTyping({
          id: uid(),
          role: 'assistant',
          kind: 'mindmap_form'
        })
      }
    } catch (err) {
      replaceTyping({
        id: uid(),
        role: 'assistant',
        kind: 'text',
        text: 'Failed to fetch available documents. Please try again.',
      })
    }
    setBusy(false)
  }

  const sendChat = async (rawText?: string) => {
    const text = (rawText ?? input).trim()
    if (!text || busy) return

    // Intercept mind map intent — open the document picker form
    // instead of sending to the chat backend (which returns ASCII text).
    const mindmapPattern = /\b(mind\s*map|mindmap)\b/i
    if (mindmapPattern.test(text)) {
      setInput('')
      push({ id: uid(), role: 'user', kind: 'text', text })
      openMindMapForm()
      return
    }

    const selectedCourseId = activeCourseId || formCourse || (courses.length > 0 ? courses[0].id : '')
    if (!selectedCourseId) {
      toast.error('Please select a course first from the top bar.')
      return
    }

    setInput('')
    setBusy(true)
    push({ id: uid(), role: 'user', kind: 'text', text })
    push({ id: uid(), role: 'assistant', kind: 'typing' })

    try {
      const history = messages
        .filter((m): m is Extract<ChatMessage, { kind: 'text' }> => m.kind === 'text' && m.role !== 'system')
        .slice(-8)
        // Context only — keep each turn short so long answers never break chat.
        .map(m => ({ role: m.role as 'user' | 'assistant', content: m.text.length > 2000 ? `${m.text.slice(0, 1400)}\n[…]\n${m.text.slice(-500)}` : m.text }))

      const { data } = await api.post('/rag/chat', {
        course_id: selectedCourseId,
        message: text,
        history,
      })

      setActiveCourseId(selectedCourseId)

      // Only open quiz form if backend specifically flags wants_quiz = true
      if (data.wants_quiz) {
        setFormCourse(selectedCourseId)
        const kind: 'internal' | 'external' | '' = data.exam_type || (data.intent === 'exam_prep' ? 'internal' : '')
        setExamType(kind)
        setStyleAware(Boolean(kind))
        // Keep the student's own words: the backend reads "only MCQs",
        // "10 short questions", "hard" and the topic out of them.
        setTopicInput(text)
        replaceTyping({ id: uid(), role: 'assistant', kind: 'text', text: data.reply, styleMeta: data.style_meta })
        openQuizForm({ examType: kind, styleAware: Boolean(kind) })
      } else {
        replaceTyping({
          id: uid(),
          role: 'assistant',
          kind: 'text',
          text: data.reply,
          sources: data.sources || [],
          styleMeta: data.style_meta,
        })
      }
    } catch (err: any) {
      replaceTyping({
        id: uid(),
        role: 'assistant',
        kind: 'text',
        text: apiErrorMessage(err, 'Sorry — I could not process your request right now. Please try again.'),
      })
    }
    setBusy(false)
  }

  const generateQuiz = async () => {
    const courseId = formCourse || activeCourseId
    if (!courseId) { toast.error('Select a course'); return }
    if (styleAware && !examType) { toast.error('Pick Internal or External exam type'); return }
    setGenerating(true)
    setBusy(true)
    const label = styleAware
      ? `Generate ${examType} exam-style practice quiz.`
      : 'Generate quiz with the selected settings.'
    push({ id: uid(), role: 'user', kind: 'text', text: label })
    push({ id: uid(), role: 'assistant', kind: 'typing' })

    try {
      const corpus = await api.get(`/rag/corpus/${courseId}`)
      if (!corpus.data?.ready) {
        replaceTyping({
          id: uid(),
          role: 'assistant',
          kind: 'text',
          text: corpus.data?.message
            || 'This course has no indexed material yet. Ask your teacher to upload notes in Classwork first.',
        })
        setGenerating(false)
        setBusy(false)
        return
      }

      // One endpoint for all three kinds. Internal/External follow the
      // course's paper style (or fall back to a normal quiz with a notice);
      // words like "only MCQs" / "10 short questions" are honoured server-side.
      const payload = {
        course_id: courseId,
        quiz_kind: styleAware && examType ? examType : 'normal',
        topic_tags: topicInput ? topicInput.split(',').map(t => t.trim()).filter(Boolean) : [],
        difficulty,
        question_count: questionCount,
        question_types: questionTypes,
        prompt: topicInput || undefined,
      }
      const { data } = await api.post<GeneratedSet>('/rag/quiz/generate', payload)

      let attemptId: string | null = null
      try {
        const attempt = await api.post('/rag/attempts', { set_id: data.id })
        attemptId = attempt.data.id
      } catch { /* optional */ }

      const msgId = uid()
      setActiveCourseId(courseId)
      setAttemptByMsg(prev => ({ ...prev, [msgId]: attemptId }))
      const cfg = data.generation_config || {}
      const followed = Boolean(cfg.follows_paper_style)
      const kindLabel = followed ? `**${String(data.exam_type).toUpperCase()} paper-style** quiz` : `**${data.difficulty || difficulty}** practice quiz`
      const marksNote = followed && data.total_marks ? ` worth **${data.total_marks} marks**` : ''
      const notes = (data.warnings || []).map(w => `- ${w}`).join('\n')
      replaceTyping({
        id: uid(),
        role: 'assistant',
        kind: 'text',
        text: `Here's your ${kindLabel} with **${data.questions?.length || 0} question(s)**${marksNote}, grounded in your course material. Answer below and submit!${notes ? `\n\n${notes}` : ''}`,
      })
      push({ id: msgId, role: 'assistant', kind: 'quiz', set: data, attemptId })
    } catch (err: any) {
      replaceTyping({
        id: uid(),
        role: 'assistant',
        kind: 'text',
        text: apiErrorMessage(err, 'Generation failed. Please check backend LLM status.'),
      })
    }
    setGenerating(false)
    setBusy(false)
  }

  const submitQuiz = async (msg: Extract<ChatMessage, { kind: 'quiz' }>) => {
    const attemptId = attemptByMsg[msg.id] || msg.attemptId
    if (!attemptId) {
      toast.error('Could not start a quiz attempt — try generating again.')
      return
    }
    try {
      const { data } = await api.post(`/rag/attempts/${attemptId}/submit`, { answers: answers[msg.id] || {} })
      setSubmittedSets(prev => ({ ...prev, [msg.id]: true }))
      const written = (msg.set.questions || []).filter(q => !AUTO_MARKED.has(q.question_type)).length
      push({
        id: uid(),
        role: 'assistant',
        kind: 'score',
        score: data.score || 0,
        autoTotal: data.auto_graded_marks || 0,
        written,
      })
      toast.success('Quiz submitted — saved to your history')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Submission failed'))
    }
  }

  // ── Quiz history ─────────────────────────────────────────────
  const loadHistory = async () => {
    setHistoryLoading(true)
    try {
      const { data } = await api.get<QuizHistoryItem[]>('/rag/quiz-history')
      setHistory(Array.isArray(data) ? data : [])
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not load your quiz history'))
    }
    setHistoryLoading(false)
  }

  const openHistory = () => { setShowHistory(true); void loadHistory() }

  const retakeQuiz = async (item: QuizHistoryItem) => {
    setHistoryBusyId(item.id)
    try {
      const { data: set } = await api.get<GeneratedSet>(`/rag/sets/${item.id}`)
      const attempt = await api.post('/rag/attempts', { set_id: item.id })
      const msgId = uid()
      setActiveCourseId(item.course_id)
      setAttemptByMsg(prev => ({ ...prev, [msgId]: attempt.data.id }))
      push({ id: uid(), role: 'assistant', kind: 'text',
        text: `Retaking **${historyTitle(item)}** (${item.total_questions} questions). Attempt ${item.attempt_count + 1} — good luck!` })
      push({ id: msgId, role: 'assistant', kind: 'quiz', set, attemptId: attempt.data.id })
      setShowHistory(false)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not open this quiz'))
    }
    setHistoryBusyId(null)
  }

  const reviewAttempt = async (item: QuizHistoryItem, attemptId: string) => {
    setHistoryBusyId(attemptId)
    try {
      const [{ data: set }, { data: attempt }] = await Promise.all([
        api.get<GeneratedSet>(`/rag/sets/${item.id}`),
        api.get(`/rag/attempts/${attemptId}`),
      ])
      const msgId = uid()
      setAnswers(prev => ({ ...prev, [msgId]: attempt.answers || {} }))
      setSubmittedSets(prev => ({ ...prev, [msgId]: true }))
      push({ id: msgId, role: 'assistant', kind: 'quiz', set: { ...set, questions: attempt.questions?.length ? attempt.questions : set.questions },
        attemptId, reviewedAt: attempt.submitted_at })
      setShowHistory(false)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not open this attempt'))
    }
    setHistoryBusyId(null)
  }

  const generateMindMap = async () => {
    const courseId = formCourse || activeCourseId
    if (!courseId) { toast.error('Select a course'); return }
    if (!selectedDocId) { toast.error('Select a document'); return }
    
    setGenerating(true)
    setBusy(true)
    
    const docName = mindmapDocs.find(d => d.id === selectedDocId)?.file_name || 'Document'
    const label = `Generate a mind map for: ${docName}${mindmapTopic ? ` (Focus: ${mindmapTopic})` : ''}`
    
    push({ id: uid(), role: 'user', kind: 'text', text: label })
    push({ id: uid(), role: 'assistant', kind: 'typing' })
    
    try {
      const payload = {
        material_id: selectedDocId,
        topic: mindmapTopic || undefined
      }
      
      const res = await api.post('/rag/mindmap/generate', payload)
      const data = res.data
      
      setActiveCourseId(courseId)
      
      replaceTyping({
        id: uid(),
        role: 'assistant',
        kind: 'text',
        text: `Here's your mind map generated from **${docName}**.`
      })
      
      push({
        id: uid(),
        role: 'assistant',
        kind: 'mindmap',
        tree: data.tree,
        title: data.tree?.title,
        documentName: docName
      })
      
    } catch (err: any) {
      replaceTyping({
        id: uid(),
        role: 'assistant',
        kind: 'text',
        text: apiErrorMessage(err, 'Failed to generate mind map. The document might need to be re-indexed.'),
      })
    }
    
    setGenerating(false)
    setBusy(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendChat()
    }
  }

  return (
    <div className="quiz-chat-shell">
      {/* Header Bar */}
      <div className="quiz-chat-header-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: 'linear-gradient(135deg, #4285F4, #1A73E8)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(66, 133, 244, 0.25)',
            }}
          >
            <Sparkles size={22} color="#ffffff" />
          </div>
          <div>
            <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              Quiz Generation & RAG Chat
            </h1>
            <p className="text-muted text-small" style={{ margin: '2px 0 0' }}>
              Ask questions or create grounded practice quizzes from your course material
            </p>
          </div>
        </div>

        {/* Course Selector & New Quiz Action */}
        <div className="quiz-header-actions">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'var(--color-surface-2)', padding: '4px 10px', borderRadius: 8, border: '1px solid var(--color-border)' }}>
            <Book size={14} color="var(--color-primary)" />
            <select
              style={{
                border: 'none',
                background: 'transparent',
                fontSize: 13.5,
                fontWeight: 600,
                color: 'var(--color-text)',
                outline: 'none',
                cursor: 'pointer',
              }}
              value={activeCourseId || formCourse}
              onChange={e => {
                const cid = e.target.value
                setActiveCourseId(cid)
                setFormCourse(cid)
              }}
            >
              <option value="">Select Course...</option>
              {courses.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          <button
            className="btn btn-primary btn-sm"
            style={{ gap: 6, padding: '8px 14px', borderRadius: 8 }}
            onClick={() => openQuizForm()}
          >
            <Plus size={15} /> Create Quiz
          </button>
          
          <button
            className="btn btn-secondary btn-sm"
            style={{ gap: 6, padding: '8px 14px', borderRadius: 8, background: 'var(--color-surface-2)', color: 'var(--color-text)' }}
            onClick={() => openMindMapForm()}
          >
            <Share2 size={15} /> Generate Mind Map
          </button>

          <button
            className="btn btn-secondary btn-sm"
            style={{ gap: 6, padding: '8px 14px', borderRadius: 8, background: 'var(--color-surface-2)', color: 'var(--color-text)' }}
            onClick={openHistory}
          >
            <History size={15} /> History
          </button>
        </div>
      </div>

      {/* Main Chat Window (Full Expanded Height & Width) */}
      <div className="quiz-chat-window">
        <div className="quiz-chat-messages">
          {messages.map(msg => {
            if (msg.kind === 'typing') {
              return (
                <div key={msg.id} className="chat-row assistant">
                  <div className="chat-avatar assistant-avatar">
                    <Sparkles size={16} />
                  </div>
                  <div className="chat-bubble assistant typing">
                    <span className="dot" /><span className="dot" /><span className="dot" />
                  </div>
                </div>
              )
            }

            if (msg.kind === 'text') {
              const isAssistant = msg.role === 'assistant'
              return (
                <div key={msg.id} className={`chat-row ${msg.role}`}>
                  {isAssistant && (
                    <div className="chat-avatar assistant-avatar">
                      <Sparkles size={16} />
                    </div>
                  )}
                  <div className={`chat-bubble ${msg.role}`}>
                    {isAssistant ? (
                      <MarkdownRenderer content={msg.text} />
                    ) : (
                      <div style={{ whiteSpace: 'pre-wrap' }}>{msg.text}</div>
                    )}

                    {isAssistant && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          marginTop: 12,
                          paddingTop: 10,
                          borderTop: '1px solid var(--color-border)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm text-small"
                          style={{ gap: 4 }}
                          onClick={() => {
                            navigator.clipboard.writeText(msg.text)
                            toast.success('Answer copied to clipboard!')
                          }}
                        >
                          <Copy size={13} /> Copy Answer
                        </button>
                      </div>
                    )}

                    {msg.sources && msg.sources.length > 0 && (
                      <details style={{ marginTop: 12 }}>
                        <summary className="text-muted text-small" style={{ marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4, fontWeight: 600, cursor: 'pointer', userSelect: 'none' }}>
                          <BookOpen size={13} color="var(--color-primary)" /> Cited Course Material ({msg.sources.length} chunks)
                        </summary>
                        <div className="sources-panel">
                          {msg.sources.map((src, i) => (
                            <div key={i} className="source-chunk" style={{ whiteSpace: 'pre-wrap' }}>
                              {formatSourceText(src as any)}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                  {!isAssistant && (
                    <div className="chat-avatar user-avatar">
                      <User size={16} />
                    </div>
                  )}
                </div>
              )
            }

            if (msg.kind === 'quiz_form') {
              return (
                <div key={msg.id} className="chat-row assistant">
                  <div className="chat-avatar assistant-avatar">
                    <Sparkles size={16} />
                  </div>
                  <div className="chat-bubble assistant quiz-form-card">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                      <div className="font-semibold" style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Sparkles size={18} color="var(--color-primary)" />
                        {followsPaper ? `${examType === 'internal' ? 'Internal' : 'External'} Paper-Style Quiz` : 'Quiz Builder'}
                      </div>
                      <span className="badge badge-blue">Interactive RAG</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div className="grid-2" style={{ gap: 12 }}>
                        <div className="input-group">
                          <label className="input-label">Target Course</label>
                          <select className="input" value={formCourse || activeCourseId} onChange={e => setFormCourse(e.target.value)}>
                            <option value="">Select a course...</option>
                            {courses.map(c => (
                              <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                            ))}
                          </select>
                        </div>
                        <div className="input-group">
                          <label className="input-label">Difficulty Level</label>
                          <select className="input" value={difficulty} onChange={e => setDifficulty(e.target.value)}>
                            <option value="easy">Easy (Fundamentals)</option>
                            <option value="medium">Medium (Standard Exam)</option>
                            <option value="hard">Hard (Advanced Reasoning)</option>
                          </select>
                        </div>
                      </div>

                      <div className="input-group">
                        <label className="input-label">Quiz Type</label>
                        <div className="quiz-kind-switch" role="radiogroup" aria-label="Quiz type">
                          {([
                            ['', 'Normal quiz', 'Practice with your own settings'],
                            ['internal', 'Internal', "Follows your subject's internal paper"],
                            ['external', 'External', "Follows your subject's external paper"],
                          ] as const).map(([value, title, hint]) => {
                            const active = (styleAware ? examType : '') === value
                            return (
                              <button key={value || 'normal'} type="button" role="radio" aria-checked={active}
                                className={`quiz-kind-option ${active ? 'active' : ''}`}
                                onClick={() => { setExamType(value); setStyleAware(Boolean(value)) }}>
                                <span className="font-semibold">{title}</span>
                                <span className="text-muted" style={{ fontSize: 11.5 }}>{hint}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {styleAware && examType && (
                        <div className={`paper-preview ${followsPaper ? 'ok' : 'none'}`}>
                          {paperLoading ? (
                            <span className="text-muted">Checking this subject's {examType} paper style…</span>
                          ) : followsPaper && paperLookup?.blueprint ? (
                            <>
                              <div className="font-semibold" style={{ marginBottom: 6 }}>
                                {examType === 'internal' ? 'Internal' : 'External'} paper pattern
                                {paperLookup.blueprint.total_marks ? ` · ${paperLookup.blueprint.total_marks} marks` : ''}
                                <span className="badge badge-green" style={{ marginLeft: 8 }}>
                                  {paperLookup.blueprint.source === 'teacher' ? 'Set by your teacher' : 'From past papers'}
                                </span>
                              </div>
                              <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2 }}>
                                {paperLookup.blueprint.sections.map((sec, i) => (
                                  <li key={i}>
                                    <strong>{sec.label}</strong>: {sec.attempt < sec.count ? `any ${sec.attempt} of ${sec.count}` : sec.count} × {sec.marks_each} marks · {sec.question_type.replace('_', ' ')}
                                  </li>
                                ))}
                              </ul>
                              <div className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>
                                Tip: type "only MCQs" or "only long answers" below to practise just that part.
                              </div>
                            </>
                          ) : (
                            <span>No {examType} paper style has been set for this subject yet — you'll get a <strong>normal quiz</strong> instead.</span>
                          )}
                        </div>
                      )}

                      <div className="grid-2" style={{ gap: 12 }}>
                        <div className="input-group">
                          <label className="input-label">Topic / request (optional)</label>
                          <input className="input" placeholder='e.g. "MCQs on sorting" or "10 short questions on deadlock"'
                            value={topicInput} onChange={e => setTopicInput(e.target.value)} />
                        </div>
                        {followsPaper ? (
                          <div className="input-group">
                            <label className="input-label">Number of Questions</label>
                            <div className="input" style={{ background: 'var(--color-surface-2)', color: 'var(--color-text-2)' }}>
                              Set by the paper ({paperLookup?.blueprint?.sections.reduce((n, s) => n + s.count, 0)} questions)
                            </div>
                          </div>
                        ) : (
                          <div className="input-group">
                            <label className="input-label">Number of Questions</label>
                            <input className="input" type="number" min={1} max={30} value={questionCount}
                              onChange={e => setQuestionCount(Math.max(1, Math.min(30, Number(e.target.value) || 5)))} />
                          </div>
                        )}
                      </div>

                      {!followsPaper && <div>
                        <label className="input-label" style={{ marginBottom: 6 }}>Question Formats <span className="text-muted" style={{ fontWeight: 400 }}>(words in your request, like "only MCQs", take priority)</span></label>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {['mcq', 'short_answer', 'true_false', 'long_answer'].map(qt => (
                            <label key={qt} className={`badge ${questionTypes.includes(qt) ? 'badge-blue' : 'badge-gray'}`}
                              style={{ cursor: 'pointer', padding: '6px 14px', fontSize: 13, textTransform: 'capitalize' }}>
                              <input type="checkbox" hidden checked={questionTypes.includes(qt)}
                                onChange={() => {
                                  setQuestionTypes(prev =>
                                    prev.includes(qt) ? prev.filter(t => t !== qt) : [...prev, qt]
                                  )
                                }} />
                              {qt.replace('_', ' ')}
                            </label>
                          ))}
                        </div>
                      </div>}

                      <button className="btn btn-primary" onClick={generateQuiz}
                        disabled={generating || paperLoading || (!formCourse && !activeCourseId) || (!followsPaper && questionTypes.length === 0)}
                        style={{ alignSelf: 'flex-start', padding: '10px 22px', fontSize: 14 }}>
                        {generating
                          ? (followsPaper ? `Writing your ${examType} paper…` : 'Generating from Course Material…')
                          : <><Send size={15} /> {followsPaper ? `Generate ${examType === 'internal' ? 'Internal' : 'External'} Paper Quiz` : 'Generate Quiz'}</>}
                      </button>
                    </div>
                  </div>
                </div>
              )
            }

            if (msg.kind === 'score') {
              return (
                <div key={msg.id} className="chat-row assistant">
                  <div className="chat-avatar assistant-avatar">
                    <Sparkles size={16} />
                  </div>
                  <div className="chat-bubble assistant score-card">
                    <h3 style={{ marginBottom: 6, fontSize: 18 }}>Quiz Completed</h3>
                    {msg.autoTotal > 0 ? (
                      <>
                        <p style={{ fontSize: 36, fontWeight: 800, color: 'var(--color-primary)', margin: '4px 0' }}>
                          {msg.score} / {msg.autoTotal}
                        </p>
                        <p className="text-muted" style={{ fontSize: 14 }}>
                          {Math.round((msg.score / Math.max(msg.autoTotal, 1)) * 100)}% on auto-marked questions
                        </p>
                      </>
                    ) : (
                      <p style={{ fontSize: 18, fontWeight: 600, margin: '6px 0' }}>Written answers — compare with the model answers above</p>
                    )}
                    {msg.written > 0 && msg.autoTotal > 0 && (
                      <p className="text-muted" style={{ fontSize: 13, marginTop: 4 }}>
                        Plus {msg.written} written answer{msg.written === 1 ? '' : 's'} to self-check against the model answers.
                      </p>
                    )}
                    <p className="text-muted" style={{ fontSize: 12.5, marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
                      <History size={13} /> Saved to your quiz history
                    </p>
                    <button className="btn btn-secondary" style={{ marginTop: 14, gap: 6 }}
                      onClick={() => openQuizForm({ styleAware, examType: examType || undefined })}>
                      <RotateCcw size={16} /> Take Another Quiz
                    </button>
                    <button className="btn btn-ghost" style={{ marginTop: 14, marginLeft: 8, gap: 6 }} onClick={openHistory}>
                      <History size={16} /> View History
                    </button>
                  </div>
                </div>
              )
            }

            if (msg.kind === 'quiz') {
              const submitted = Boolean(submittedSets[msg.id])
              return (
                <div key={msg.id} className="chat-row assistant">
                  <div className="chat-avatar assistant-avatar">
                    <Sparkles size={16} />
                  </div>
                  <div className="chat-bubble assistant quiz-thread" style={{ maxWidth: '100%', width: '100%' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      {msg.reviewedAt && (
                        <div className="quiz-review-banner">
                          <Eye size={16} /> Reviewing your attempt from {formatWhen(msg.reviewedAt)} — your answers and the correct answers are shown.
                        </div>
                      )}
                      {(msg.set.questions || []).map((q: GeneratedQuestion, idx: number, all: GeneratedQuestion[]) => {
                        const sectionInfo = (msg.set.generation_config?.sections || []).find((s: any) => s.label && s.label === q.section)
                        const newSection = Boolean(q.section && sectionInfo && (idx === 0 || all[idx - 1].section !== q.section))
                        return (
                        <Fragment key={q.id}>
                        {newSection && (
                          <div className="quiz-section-header">
                            <span className="font-semibold">{q.section}</span>
                            <span className="text-muted">
                              {sectionInfo.attempt < sectionInfo.count ? `Answer any ${sectionInfo.attempt} of ${sectionInfo.count}` : `Answer all ${sectionInfo.count}`}
                              {' · '}{sectionInfo.marks_each} {sectionInfo.marks_each === 1 ? 'mark' : 'marks'} each
                            </span>
                          </div>
                        )}
                        <div className="question-card" style={{ padding: 18, border: '1px solid var(--color-border)', borderRadius: 12, background: 'var(--color-surface)' }}>
                          <div className="flex-between" style={{ marginBottom: 12 }}>
                            <span className="font-semibold" style={{ fontSize: 15 }}>
                              Question {idx + 1} <span className="badge badge-ai" style={{ marginLeft: 8 }}>Grounded RAG</span>
                            </span>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <span className="badge badge-gray">{q.marks} {q.marks === 1 ? 'mark' : 'marks'}</span>
                              {q.bloom_level && <span className="badge badge-purple">{q.bloom_level}</span>}
                            </div>
                          </div>

                          <p style={{ marginBottom: 14, lineHeight: 1.6, fontSize: 15, fontWeight: 500 }}>{q.question_text}</p>

                          {q.question_type === 'mcq' && q.options && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              {q.options.map((opt, oi) => {
                                const isSelected = getAnswer(msg.id, q.id) === opt
                                const isCorrect = submitted && isMcqCorrect(opt, q.correct_answer)
                                return (
                                  <label key={oi} style={{
                                    display: 'flex', alignItems: 'center', gap: 10,
                                    padding: '10px 14px', borderRadius: 8, cursor: submitted ? 'default' : 'pointer',
                                    border: `2px solid ${isSelected ? 'var(--color-primary)' : 'var(--color-border)'}`,
                                    background: submitted
                                      ? isCorrect ? '#E6F4EA' : isSelected ? '#FCE8E6' : 'white'
                                      : isSelected ? 'var(--color-primary-bg)' : 'white',
                                    transition: 'all 0.15s ease',
                                  }}>
                                    <input type="radio" name={`${msg.id}-${q.id}`} value={opt}
                                      checked={isSelected} disabled={submitted}
                                      onChange={() => setAnswer(msg.id, q.id, opt)} />
                                    <span style={{ flex: 1, fontSize: 14 }}>{opt}</span>
                                    {submitted && isCorrect && <CheckCircle size={18} color="#0F9D58" />}
                                    {submitted && isSelected && !isCorrect && <XCircle size={18} color="#DB4437" />}
                                  </label>
                                )
                              })}
                            </div>
                          )}

                          {(q.question_type === 'short_answer' || q.question_type === 'fill_blank' || q.question_type === 'long_answer') && (
                            <textarea className="input" rows={2} placeholder="Type your answer here..."
                              value={getAnswer(msg.id, q.id) || ''} disabled={submitted}
                              onChange={e => setAnswer(msg.id, q.id, e.target.value)} />
                          )}

                          {q.question_type === 'true_false' && (
                            <div style={{ display: 'flex', gap: 10 }}>
                              {['True', 'False'].map(opt => (
                                <button key={opt}
                                  className={`btn ${getAnswer(msg.id, q.id) === opt ? 'btn-primary' : 'btn-secondary'}`}
                                  disabled={submitted}
                                  style={{ padding: '8px 20px' }}
                                  onClick={() => setAnswer(msg.id, q.id, opt)}>
                                  {opt}
                                </button>
                              ))}
                            </div>
                          )}

                          {submitted && (
                            <div style={{
                              marginTop: 14, padding: 14, borderRadius: 8,
                              background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 13.5,
                            }}>
                              <p><strong>Correct Answer:</strong> {q.correct_answer}</p>
                              {q.explanation && <p style={{ marginTop: 6, color: '#475569' }}><strong>Explanation:</strong> {q.explanation}</p>}
                            </div>
                          )}

                          {q.source_texts && q.source_texts.length > 0 && (
                            <div style={{ marginTop: 12 }}>
                              <button className="btn btn-ghost text-small" style={{ gap: 4 }}
                                onClick={() => setExpandedSources(prev => ({ ...prev, [q.id]: !prev[q.id] }))}>
                                <BookOpen size={14} /> {expandedSources[q.id] ? 'Hide' : 'View'} Cited Material Excerpts
                                {expandedSources[q.id] ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </button>
                              {expandedSources[q.id] && (
                                <div className="sources-panel" style={{ marginTop: 8 }}>
                                  {q.source_texts.map((src, si) => (
                                    <div key={si} className="source-chunk" style={{ whiteSpace: 'pre-wrap' }}>
                                      {formatSourceText(src)}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        </Fragment>
                        )
                      })}

                      {!submitted && (msg.set.questions?.length || 0) > 0 && (
                        <button className="btn btn-primary" onClick={() => submitQuiz(msg)}
                          style={{ padding: '12px 32px', alignSelf: 'center', fontSize: 15, borderRadius: 10 }}>
                          Submit Practice Quiz
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            }

            if (msg.kind === 'mindmap_form') {
              return (
                <div key={msg.id} className="chat-row assistant">
                  <div className="chat-avatar assistant-avatar">
                    <Sparkles size={16} />
                  </div>
                  <div className="chat-bubble assistant quiz-form-card">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                      <div className="font-semibold" style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Share2 size={18} color="var(--color-primary)" />
                        AI Mind Map Generator
                      </div>
                      <span className="badge badge-purple">Visual AI</span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div className="input-group">
                        <label className="input-label">Select Document</label>
                        <select className="input" value={selectedDocId} onChange={e => setSelectedDocId(e.target.value)}>
                          {mindmapDocs.map(doc => (
                            <option key={doc.id} value={doc.id}>{doc.file_name}</option>
                          ))}
                        </select>
                      </div>

                      <div className="input-group">
                        <label className="input-label">Focus Topic (Optional)</label>
                        <input className="input" placeholder="e.g. Key Concepts, specific chapter, etc."
                          value={mindmapTopic} onChange={e => setMindmapTopic(e.target.value)} />
                      </div>

                      <button className="btn btn-primary" onClick={generateMindMap}
                        disabled={generating || !selectedDocId}
                        style={{ alignSelf: 'flex-start', padding: '10px 22px', fontSize: 14 }}>
                        {generating
                          ? 'Generating Mind Map…'
                          : <><Sparkles size={15} /> Generate Mind Map</>}
                      </button>
                    </div>
                  </div>
                </div>
              )
            }
            
            if (msg.kind === 'mindmap') {
              // Lazily create a ref for this mindmap message
              if (!mindmapRefs.current[msg.id]) {
                mindmapRefs.current[msg.id] = createRef<MindmapViewHandle>()
              }
              const mmRef = mindmapRefs.current[msg.id]
              return (
                <div key={msg.id} className="chat-row assistant">
                  <div className="chat-avatar assistant-avatar">
                    <Sparkles size={16} />
                  </div>
                  <div className="chat-bubble assistant" style={{ maxWidth: '100%', width: '100%', padding: '20px' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <h3 style={{ margin: 0, fontSize: 18, color: 'var(--color-text)' }}>{msg.title || 'Mind Map'}</h3>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className="badge badge-purple" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Share2 size={12} /> From {msg.documentName}
                          </span>
                          <button
                            onClick={() => mmRef.current?.openFullscreen()}
                            title="Expand to Fullscreen"
                            className="btn btn-ghost"
                            style={{
                              padding: '6px',
                              borderRadius: '8px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: 'var(--color-primary)',
                            }}
                          >
                            <Maximize2 size={16} />
                          </button>
                        </div>
                      </div>
                      
                      <MindmapView ref={mmRef} rootNode={msg.tree} hideInlineExpand />
                    </div>
                  </div>
                </div>
              )
            }

            return null
          })}
          <div ref={bottomRef} />
        </div>

        {/* Expanded Bottom Composer with Action Chips */}
        <div className="quiz-chat-composer">
          <div className="quick-prompts">
            {[
              'Generate a quiz',
              'Generate a mind map',
              'Prepare me for internal exam',
              'Explain merge sort',
              'Solve step by step: time complexity of quicksort',
              'What should I revise?',
            ].map(p => (
              <button key={p} className="quick-prompt-btn"
                onClick={() => sendChat(p)} disabled={busy}>
                <Sparkles size={13} color="var(--color-primary)" />
                {p}
              </button>
            ))}
          </div>
          <div className="composer-row">
            <textarea
              ref={inputRef}
              className="input chat-input"
              rows={1}
              placeholder="Ask anything — 'explain merge sort', 'step by step...', 'prepare for internal exam'..."
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={busy}
            />
            <button
              className="btn btn-primary btn-icon"
              style={{ width: 48, height: 48, borderRadius: 12, flexShrink: 0 }}
              onClick={() => sendChat()}
              disabled={busy || !input.trim()}
              title="Send Message"
            >
              <Send size={19} />
            </button>
          </div>
        </div>
      </div>
      {showHistory && (
        <>
          <div className="history-overlay" onClick={() => setShowHistory(false)} />
          <aside className="slideover history-panel" aria-label="Quiz history">
            <div className="history-head">
              <div>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><History size={18} /> Quiz History</h3>
                <p className="text-muted text-small">Every quiz you generate is saved here. Retake it any time — each attempt is recorded.</p>
              </div>
              <button className="btn btn-ghost btn-icon" aria-label="Close" onClick={() => setShowHistory(false)}><X size={18} /></button>
            </div>
            <div className="history-body">
              {historyLoading ? (
                [1, 2, 3].map(i => <div key={i} className="skeleton" style={{ height: 120, marginBottom: 12 }} />)
              ) : history.length === 0 ? (
                <div className="text-muted" style={{ textAlign: 'center', padding: '48px 16px' }}>
                  <History size={36} strokeWidth={1.5} style={{ marginBottom: 8 }} />
                  <p>No saved quizzes yet. Generate one and it will appear here.</p>
                </div>
              ) : (
                <div className="stagger" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {history.map(item => {
                    const best = item.attempts.find(a => a.id === item.best_attempt_id)
                    const bestScore = best ? attemptScore(best) : null
                    return (
                      <div key={item.id} className="history-card">
                        <div className="flex-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                          <div style={{ minWidth: 0 }}>
                            <div className="font-semibold" style={{ overflowWrap: 'anywhere' }}>{historyTitle(item)}</div>
                            <div className="text-muted text-small" style={{ marginTop: 2 }}>
                              {item.course_code || item.course_name} · {item.total_questions} questions
                              {item.follows_paper_style && item.total_marks ? ` · ${item.total_marks} marks` : ''}
                              {item.difficulty && !item.follows_paper_style ? ` · ${item.difficulty}` : ''}
                            </div>
                            <div className="text-muted text-small" style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                              <Clock size={12} /> Created {formatWhen(item.created_at)}
                            </div>
                          </div>
                          {bestScore && bestScore.pct !== null && (
                            <span className="badge badge-green" title="Best score" style={{ flexShrink: 0 }}>
                              <Trophy size={12} /> {bestScore.pct}%
                            </span>
                          )}
                        </div>

                        {item.attempts.length > 0 ? (
                          <ul className="history-attempts">
                            {item.attempts.map((a, i) => {
                              const sc = attemptScore(a)
                              return (
                                <li key={a.id}>
                                  <span className="text-muted">Attempt {item.attempts.length - i}</span>
                                  <span>{formatWhen(a.submitted_at)}</span>
                                  <span className="font-semibold">
                                    {sc.label}{sc.pct !== null ? ` (${sc.pct}%)` : ''}
                                  </span>
                                  <button className="btn btn-ghost btn-sm" disabled={historyBusyId === a.id}
                                    onClick={() => void reviewAttempt(item, a.id)} aria-label={`Review attempt ${item.attempts.length - i}`}>
                                    {historyBusyId === a.id ? <Loader2 size={14} className="spin" /> : <Eye size={14} />} Review
                                  </button>
                                </li>
                              )
                            })}
                          </ul>
                        ) : (
                          <p className="text-muted text-small" style={{ marginTop: 8 }}>Not attempted yet.</p>
                        )}

                        <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} disabled={historyBusyId === item.id}
                          onClick={() => void retakeQuiz(item)}>
                          {historyBusyId === item.id ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />}
                          {item.attempt_count ? 'Retake quiz' : 'Take quiz'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </aside>
        </>
      )}
    </div>
  )
}
