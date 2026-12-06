import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, createRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import api, { apiErrorMessage, cachedGet } from '@/lib/api'
import type { Course, GeneratedSet, GeneratedQuestion, BlueprintLookup } from '@/lib/types'
import { cleanStudentText, formatSourceText } from '@/lib/types'
import {
  Sparkles, Send, BookOpen, ChevronDown, ChevronUp, RotateCcw, CheckCircle2, XCircle,
  Copy, Plus, Minus, Book, Share2, Maximize2, History, X, Loader2, ListChecks, FileText,
  GraduationCap, MessageCircleQuestion, CircleHelp, MinusCircle, Check, SquarePen, Trophy,
  PanelLeft, PanelLeftClose, PanelLeftOpen, Pencil, Trash2, MessageSquare, CloudOff,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { differenceInCalendarDays, format, isToday, isYesterday } from 'date-fns'
import MarkdownRenderer from '@/components/common/MarkdownRenderer'
import MindmapView, { type MindmapNode, type MindmapViewHandle } from '@/components/common/MindmapView'

// ── Types ────────────────────────────────────────────────────

type ChatRole = 'user' | 'assistant'
type ExamKind = 'internal' | 'external' | ''

interface QuestionResult {
  question_id: string
  student_answer: string | null
  correct_answer: string
  is_correct: boolean | null
  auto_graded: boolean
  marks: number
  awarded: number
}

interface QuizOutcome {
  score: number
  autoTotal: number
  results: QuestionResult[]
}

type ChatMessage =
  | { id: string; role: ChatRole; kind: 'text'; text: string; sources?: Array<Record<string, unknown> | string> }
  | { id: string; role: 'assistant'; kind: 'quiz_form' }
  | { id: string; role: 'assistant'; kind: 'mindmap_form' }
  | { id: string; role: 'assistant'; kind: 'quiz'; set: GeneratedSet; attemptId: string | null }
  | { id: string; role: 'assistant'; kind: 'mindmap'; tree: MindmapNode; title?: string; documentName: string }
  | { id: string; role: 'assistant'; kind: 'typing'; task?: 'quiz' | 'mindmap' | 'chat' }

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const QUESTION_FORMATS: Array<[string, string]> = [
  ['mcq', 'Multiple choice'],
  ['short_answer', 'Short answer'],
  ['true_false', 'True / False'],
  ['long_answer', 'Long answer'],
]

const EXAMPLE_PROMPTS = [
  'Summarise the key topics of this course',
  'What should I revise first?',
  'Explain the hardest topic in simple words',
  'Give me 10 MCQs on the first unit',
]

// What the student sees while a quiz is being written (usually 5–20 s).
function generationStage(seconds: number): string {
  if (seconds < 3) return 'Reading your course material…'
  if (seconds < 12) return 'Writing questions from your notes…'
  if (seconds < 25) return 'Checking every answer against the material…'
  return 'The AI service is busy right now — still working, please wait…'
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function isMcqCorrect(opt: string, correctAnswer: string): boolean {
  const ans = (correctAnswer || '').trim().toLowerCase()
  const option = (opt || '').trim().toLowerCase()
  if (!ans || !option) return false
  if (/^[a-e]$/.test(ans)) {
    return option.startsWith(`${ans})`) || option.startsWith(`${ans}.`) || option.startsWith(`${ans} `) || option.startsWith(`(${ans})`)
  }
  return option === ans || option.includes(ans)
}

/** "B) Hadoop" -> { letter: "B", text: "Hadoop" } */
function splitOption(opt: string, index: number): { letter: string; text: string } {
  const m = /^\s*\(?([A-Ea-e])[).:-]\s+([\s\S]*)$/.exec(opt)
  if (m) return { letter: m[1].toUpperCase(), text: m[2] }
  return { letter: String.fromCharCode(65 + index), text: opt }
}

function quizTitle(set: GeneratedSet): string {
  if (set.generation_config?.follows_paper_style) {
    return `${set.exam_type === 'external' ? 'External' : 'Internal'} paper`
  }
  return 'Practice quiz'
}

const hasAnswer = (v?: string | null) => Boolean((v || '').trim())

// ── Saved chats ──────────────────────────────────────────────

interface ConversationSummary {
  id: string
  title: string
  course_id: string | null
  course_code?: string | null
  course_name?: string | null
  message_count: number
  updated_at: string
}

interface SavedState {
  answers?: Record<string, Record<string, string>>
  attemptByMsg?: Record<string, string | null>
  outcomes?: Record<string, QuizOutcome>
}

const SAVED_KINDS = new Set(['text', 'quiz', 'mindmap'])

/** What gets stored: real turns only (no spinners or open forms), with source excerpts trimmed. */
function persistable(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter(m => SAVED_KINDS.has(m.kind)).map(m => {
    if (m.kind !== 'quiz') return m
    const questions = (m.set.questions || []).map(q => ({
      ...q,
      source_texts: (q.source_texts || []).slice(0, 3).map(src =>
        typeof src === 'string' ? src.slice(0, 2000) : { ...src, text: (src.text || '').slice(0, 2000) }),
    }))
    return { ...m, set: { ...m.set, questions } }
  })
}

/** Restored transcript: drop anything malformed rather than crash the page. */
function restorable(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((m): m is ChatMessage =>
    Boolean(m) && typeof m === 'object' && typeof (m as any).id === 'string' && SAVED_KINDS.has((m as any).kind)
    && ((m as any).kind !== 'quiz' || Boolean((m as any).set?.id))
    && ((m as any).kind !== 'mindmap' || Boolean((m as any).tree)))
}

function chatTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find(m => m.kind === 'text' && m.role === 'user') as Extract<ChatMessage, { kind: 'text' }> | undefined
  if (firstUser) {
    const t = firstUser.text.replace(/\s+/g, ' ').trim()
    return t.length > 60 ? `${t.slice(0, 57)}…` : t
  }
  const quiz = messages.find(m => m.kind === 'quiz') as Extract<ChatMessage, { kind: 'quiz' }> | undefined
  return quiz ? quizTitle(quiz.set) : 'New chat'
}

function groupConversations(list: ConversationSummary[]) {
  const groups: Array<{ label: string; items: ConversationSummary[] }> = []
  const add = (label: string, item: ConversationSummary) => {
    const g = groups.find(x => x.label === label)
    if (g) g.items.push(item); else groups.push({ label, items: [item] })
  }
  const now = new Date()
  for (const c of list) {
    const d = new Date(c.updated_at)
    if (isToday(d)) add('Today', c)
    else if (isYesterday(d)) add('Yesterday', c)
    else if (differenceInCalendarDays(now, d) < 7) add('Previous 7 days', c)
    else if (differenceInCalendarDays(now, d) < 30) add('Previous 30 days', c)
    else add(format(d, 'MMMM yyyy'), c)
  }
  return groups
}

// ── Page ─────────────────────────────────────────────────────

/** Whole seconds elapsed since a Date.now() timestamp. */
function secondsSince(start: number): number {
  return Math.round((Date.now() - start) / 1000)
}

export default function QuizGenerationPage() {
  const navigate = useNavigate()
  const location = useLocation()

  const [courses, setCourses] = useState<Course[]>([])
  const [courseId, setCourseId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)

  // Quiz builder
  const [topicInput, setTopicInput] = useState('')
  const [difficulty, setDifficulty] = useState('medium')
  const [questionCount, setQuestionCount] = useState(5)
  const [questionTypes, setQuestionTypes] = useState<string[]>(['mcq', 'short_answer'])
  const [examType, setExamType] = useState<ExamKind>('')
  const [generating, setGenerating] = useState(false)
  const [genSeconds, setGenSeconds] = useState(0)
  // Paper-pattern preview, stored with the course+exam it belongs to.
  const paperKey = examType && courseId ? `${courseId}|${examType}` : null
  const [paperResult, setPaperResult] = useState<{ key: string; lookup: BlueprintLookup | null } | null>(null)
  const paperLoading = paperKey !== null && paperResult?.key !== paperKey
  const paperLookup = paperKey !== null && paperResult?.key === paperKey ? paperResult.lookup : null

  // Quiz taking — everything keyed by the quiz message id (a retake is a new message)
  const [answers, setAnswers] = useState<Record<string, Record<string, string>>>({})
  const [attemptByMsg, setAttemptByMsg] = useState<Record<string, string | null>>({})
  const [outcomes, setOutcomes] = useState<Record<string, QuizOutcome>>({})
  const [startedAt, setStartedAt] = useState<Record<string, number>>({})
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [openSources, setOpenSources] = useState<Record<string, boolean>>({})

  // Mind map builder
  const [mindmapDocs, setMindmapDocs] = useState<{ id: string; file_name: string }[]>([])
  const [selectedDocId, setSelectedDocId] = useState('')
  const [mindmapTopic, setMindmapTopic] = useState('')
  // One imperative handle per mind-map message (stable map; entries made on first use).
  const [mindmapRefs] = useState(() => new Map<string, React.RefObject<MindmapViewHandle | null>>())
  const mindmapRef = (id: string) => {
    let r = mindmapRefs.get(id)
    if (!r) { r = createRef<MindmapViewHandle>(); mindmapRefs.set(id, r) }
    return r
  }

  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // Saved chats
  const [searchParams, setSearchParams] = useSearchParams()
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [conversationsLoaded, setConversationsLoaded] = useState(false)
  const [convId, setConvId] = useState<string | null>(null)
  const [convLoading, setConvLoading] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)       // drawer (narrow screens)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('academix:tutor-sidebar') === 'collapsed' } catch { return false }
  })
  const toggleCollapsed = () => setSidebarCollapsed(prev => {
    const next = !prev
    try { localStorage.setItem('academix:tutor-sidebar', next ? 'collapsed' : 'open') } catch { /* storage blocked */ }
    return next
  })
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const convIdRef = useRef<string | null>(null)
  const sessionRef = useRef(0)          // bumps whenever a different chat is shown
  const hydratingRef = useRef(false)    // the next state change is a load, not an edit
  const saveTimer = useRef<number | null>(null)
  const savingRef = useRef(false)
  const dirtyRef = useRef(false)

  const course = useMemo(() => courses.find(c => c.id === courseId), [courses, courseId])
  const followsPaper = Boolean(examType && paperLookup?.exists)

  const getAnswer = (msgId: string, qid: string) => answers[msgId]?.[qid] || ''
  const setAnswer = (msgId: string, qid: string, value: string) => {
    setAnswers(prev => ({ ...prev, [msgId]: { ...(prev[msgId] || {}), [qid]: value } }))
    if (confirmId === msgId) setConfirmId(null)
  }

  useEffect(() => {
    cachedGet('/courses/').then(r => {
      const list: Course[] = Array.isArray(r.data) ? r.data : []
      setCourses(list)
      setCourseId(prev => prev || list[0]?.id || '')
    }).catch(() => toast.error('Could not load your courses'))
  }, [])

  // Scroll: new quizzes / forms / mind maps open at their top, chat replies at the bottom.
  const lastId = messages[messages.length - 1]?.id
  useEffect(() => {
    const last = messages[messages.length - 1]
    if (!last) return
    requestAnimationFrame(() => {
      if (last.kind === 'quiz' || last.kind === 'mindmap' || last.kind === 'quiz_form' || last.kind === 'mindmap_form') {
        document.getElementById(`msg-${last.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      } else {
        const el = scrollRef.current
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      }
    })
  }, [lastId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Elapsed timer while a quiz is being written.
  useEffect(() => {
    if (!generating) return
    const t = window.setInterval(() => setGenSeconds(s => s + 1), 1000)
    return () => window.clearInterval(t)
  }, [generating])

  // Preview the paper pattern an Internal/External quiz will follow.
  useEffect(() => {
    if (!paperKey) return
    let cancelled = false
    api.get(`/rag/blueprint/${courseId}/${examType}`)
      .then(r => { if (!cancelled) setPaperResult({ key: paperKey, lookup: r.data }) })
      .catch(() => { if (!cancelled) setPaperResult({ key: paperKey, lookup: null }) })
    return () => { cancelled = true }
  }, [paperKey, courseId, examType])

  // Auto-grow the composer.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [input])

  const push = (msg: ChatMessage) => setMessages(prev => [...prev, msg])
  const replaceTyping = (msg: ChatMessage) =>
    setMessages(prev => [...prev.filter(m => m.kind !== 'typing'), msg])
  const removeForms = (kind: 'quiz_form' | 'mindmap_form') =>
    setMessages(prev => prev.filter(m => m.kind !== kind))

  const requireCourse = () => {
    if (courseId) return true
    toast.error('Choose a course first')
    return false
  }

  // ── Builders ───────────────────────────────────────────────

  const openQuizForm = (opts?: { examType?: ExamKind; topic?: string }) => {
    if (!requireCourse()) return
    if (opts?.examType !== undefined) setExamType(opts.examType)
    if (opts?.topic !== undefined) setTopicInput(opts.topic)
    // Only one builder at a time — an old one would show stale settings.
    setMessages(prev => [...prev.filter(m => m.kind !== 'quiz_form' && m.kind !== 'mindmap_form'),
      { id: uid(), role: 'assistant', kind: 'quiz_form' }])
  }

  const openMindMapForm = async () => {
    if (!requireCourse() || busy) return
    setBusy(true)
    setMessages(prev => [...prev.filter(m => m.kind !== 'quiz_form' && m.kind !== 'mindmap_form'),
      { id: uid(), role: 'assistant', kind: 'typing', task: 'mindmap' }])
    try {
      const { data } = await api.get(`/rag/mindmap/documents/${courseId}`)
      if (!Array.isArray(data) || data.length === 0) {
        replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
          text: 'There are no indexed documents in this course yet, so a mind map can\'t be made. Ask your teacher to upload notes in Classwork.' })
      } else {
        setMindmapDocs(data)
        setSelectedDocId(data[0].id)
        setMindmapTopic('')
        replaceTyping({ id: uid(), role: 'assistant', kind: 'mindmap_form' })
      }
    } catch (err) {
      replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
        text: apiErrorMessage(err, 'Could not load the course documents. Please try again.') })
    }
    setBusy(false)
  }

  // ── Chat ───────────────────────────────────────────────────

  const sendChat = async (rawText?: string) => {
    const text = (rawText ?? input).trim()
    if (!text || busy) return
    if (!requireCourse()) return

    setInput('')
    push({ id: uid(), role: 'user', kind: 'text', text })

    if (/\b(mind\s*map|mindmap)\b/i.test(text)) {
      void openMindMapForm()
      return
    }

    setBusy(true)
    push({ id: uid(), role: 'assistant', kind: 'typing', task: 'chat' })
    try {
      const history = messages
        .filter((m): m is Extract<ChatMessage, { kind: 'text' }> => m.kind === 'text')
        .slice(-8)
        .map(m => ({ role: m.role, content: m.text.length > 2000 ? `${m.text.slice(0, 1400)}\n[…]\n${m.text.slice(-500)}` : m.text }))

      const { data } = await api.post('/rag/chat', { course_id: courseId, message: text, history })

      if (data.wants_quiz) {
        const kind: ExamKind = data.exam_type || (data.intent === 'exam_prep' ? 'internal' : '')
        replaceTyping({ id: uid(), role: 'assistant', kind: 'text', text: data.reply })
        // Keep the student's own words: the server reads "only MCQs", "10 short questions", etc.
        openQuizForm({ examType: kind, topic: text })
      } else {
        replaceTyping({ id: uid(), role: 'assistant', kind: 'text', text: data.reply, sources: data.sources || [] })
      }
    } catch (err) {
      replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
        text: apiErrorMessage(err, 'Sorry — I could not answer that right now. Please try again.') })
    }
    setBusy(false)
  }

  // ── Quiz ───────────────────────────────────────────────────

  const startQuizMessage = (set: GeneratedSet, attemptId: string | null) => {
    const msgId = uid()
    setAttemptByMsg(prev => ({ ...prev, [msgId]: attemptId }))
    setStartedAt(prev => ({ ...prev, [msgId]: Date.now() }))
    push({ id: msgId, role: 'assistant', kind: 'quiz', set, attemptId })
  }

  const generateQuiz = async () => {
    if (!requireCourse() || generating) return
    if (!followsPaper && questionTypes.length === 0) { toast.error('Pick at least one question format'); return }

    const topic = topicInput.trim()
    const summary = followsPaper
      ? `Create an ${examType} paper quiz${topic ? ` — ${topic}` : ''}`
      : `Create a ${difficulty} quiz · ${questionCount} questions${topic ? ` — ${topic}` : ''}`

    removeForms('quiz_form')
    setGenerating(true)
    setGenSeconds(0)
    setBusy(true)
    push({ id: uid(), role: 'user', kind: 'text', text: summary })
    push({ id: uid(), role: 'assistant', kind: 'typing', task: 'quiz' })

    try {
      const corpus = await api.get(`/rag/corpus/${courseId}`)
      if (!corpus.data?.ready) {
        replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
          text: corpus.data?.message || 'This course has no indexed material yet. Ask your teacher to upload notes in Classwork first.' })
        return
      }

      const { data } = await api.post<GeneratedSet>('/rag/quiz/generate', {
        course_id: courseId,
        quiz_kind: examType || 'normal',
        topic_tags: topic ? topic.split(',').map(t => t.trim()).filter(Boolean) : [],
        difficulty,
        question_count: questionCount,
        question_types: questionTypes,
        prompt: topic || undefined,
      })

      let attemptId: string | null = null
      try {
        attemptId = (await api.post('/rag/attempts', { set_id: data.id })).data.id
      } catch { /* the quiz can still be read; submit will explain */ }

      // Internal quality metrics ("mean faithfulness 0.97") aren't meant for students.
      const notes = (data.warnings || [])
        .filter(w => !/faithfulness|verified against sources/i.test(w))
        .map(w => `- ${w}`).join('\n')
      replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
        text: `Your quiz is ready — **${data.questions?.length || 0} questions** from your course material. It's saved in your Quiz History.${notes ? `\n\n${notes}` : ''}` })
      startQuizMessage(data, attemptId)
    } catch (err) {
      replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
        text: apiErrorMessage(err, 'The quiz could not be generated. Please try again in a moment.') })
    } finally {
      setGenerating(false)
      setBusy(false)
    }
  }

  const retakeSet = async (setId: string) => {
    try {
      const [{ data: set }, attempt] = await Promise.all([
        api.get<GeneratedSet>(`/rag/sets/${setId}`),
        api.post('/rag/attempts', { set_id: setId }),
      ])
      if (set.course_id) setCourseId(set.course_id)
      push({ id: uid(), role: 'assistant', kind: 'text',
        text: `Retaking **${quizTitle(set)}** (${set.questions?.length ?? 0} questions). Your new result will be added to its runs in Quiz History.` })
      startQuizMessage(set, attempt.data.id)
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not open this quiz'))
    }
  }

  // Retake requested from the Quiz History page.
  const retakeHandled = useRef<string | null>(null)
  useEffect(() => {
    const setId = (location.state as { retakeSetId?: string } | null)?.retakeSetId
    if (!setId || retakeHandled.current === setId) return
    retakeHandled.current = setId
    navigate(location.pathname, { replace: true, state: null })
    void retakeSet(setId)
  }, [location.state]) // eslint-disable-line react-hooks/exhaustive-deps

  const submitQuiz = async (msg: Extract<ChatMessage, { kind: 'quiz' }>, force = false) => {
    const attemptId = attemptByMsg[msg.id] ?? msg.attemptId
    if (!attemptId) { toast.error('This quiz could not be started — please generate it again.'); return }
    const questions = msg.set.questions || []
    const unanswered = questions.filter(q => !hasAnswer(getAnswer(msg.id, q.id))).length
    if (unanswered > 0 && !force) { setConfirmId(msg.id); return }

    setConfirmId(null)
    setSubmittingId(msg.id)
    try {
      const started = startedAt[msg.id]
      const { data } = await api.post(`/rag/attempts/${attemptId}/submit`, {
        answers: answers[msg.id] || {},
        time_spent_seconds: started ? secondsSince(started) : undefined,
      })
      setOutcomes(prev => ({ ...prev, [msg.id]: {
        score: data.score || 0,
        autoTotal: data.auto_graded_marks || 0,
        results: Array.isArray(data.results) ? data.results : [],
      } }))
      toast.success('Submitted — saved to your Quiz History')
      requestAnimationFrame(() =>
        document.getElementById(`result-${msg.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Submission failed — your answers are still here, try again.'))
    }
    setSubmittingId(null)
  }

  // ── Mind map ───────────────────────────────────────────────

  const generateMindMap = async () => {
    if (!requireCourse() || !selectedDocId || generating) return
    const docName = mindmapDocs.find(d => d.id === selectedDocId)?.file_name || 'Document'
    removeForms('mindmap_form')
    setGenerating(true)
    setGenSeconds(0)
    setBusy(true)
    push({ id: uid(), role: 'user', kind: 'text', text: `Create a mind map of ${docName}${mindmapTopic ? ` — focus: ${mindmapTopic}` : ''}` })
    push({ id: uid(), role: 'assistant', kind: 'typing', task: 'mindmap' })
    try {
      const { data } = await api.post('/rag/mindmap/generate', { material_id: selectedDocId, topic: mindmapTopic || undefined })
      replaceTyping({ id: uid(), role: 'assistant', kind: 'mindmap', tree: data.tree, title: data.tree?.title, documentName: docName })
    } catch (err) {
      replaceTyping({ id: uid(), role: 'assistant', kind: 'text',
        text: apiErrorMessage(err, 'The mind map could not be generated. The document may need to be re-indexed.') })
    } finally {
      setGenerating(false)
      setBusy(false)
    }
  }

  // ── Saved chats: autosave, open, rename, delete ───────────

  // Always reads the latest state, whenever the save actually runs.
  const snapshotRef = useRef<() => { messages: ChatMessage[]; state: SavedState; course_id: string | null }>(() => ({ messages: [], state: {}, course_id: null }))
  // Refreshed after every commit (not during render).
  useLayoutEffect(() => {
    snapshotRef.current = () => {
      const saved = persistable(messages)
      const ids = new Set(saved.map(m => m.id))
      const only = <T,>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([k]) => ids.has(k)))
      return {
        messages: saved,
        state: { answers: only(answers), attemptByMsg: only(attemptByMsg), outcomes: only(outcomes) },
        course_id: courseId || null,
      }
    }
  })

  const saveNow = async (): Promise<void> => {
    const snap = snapshotRef.current()
    if (snap.messages.length === 0) return
    if (savingRef.current) { dirtyRef.current = true; return }
    savingRef.current = true
    const session = sessionRef.current
    try {
      if (!convIdRef.current) {
        const { data } = await api.post<ConversationSummary>('/rag/conversations', { ...snap, title: chatTitle(snap.messages) })
        setConversations(prev => [data, ...prev.filter(c => c.id !== data.id)])
        if (session === sessionRef.current) {
          convIdRef.current = data.id
          setConvId(data.id)
          setSearchParams(prev => { const next = new URLSearchParams(prev); next.set('c', data.id); return next }, { replace: true })
        }
      } else {
        const { data } = await api.put<ConversationSummary>(`/rag/conversations/${convIdRef.current}`, snap)
        setConversations(prev => [data, ...prev.filter(c => c.id !== data.id)])
      }
      setSaveFailed(false)
    } catch (err) {
      setSaveFailed(true)
      console.warn('Chat autosave failed', err)
    } finally {
      savingRef.current = false
    }
    if (dirtyRef.current && session === sessionRef.current) {
      dirtyRef.current = false
      await saveNow()
    }
  }

  /** Save anything still waiting in the debounce before another chat is shown. */
  const flushSave = async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
      await saveNow()
    }
  }

  // Autosave shortly after any change to the transcript, answers or results.
  useEffect(() => {
    if (hydratingRef.current) { hydratingRef.current = false; return }
    if (persistable(messages).length === 0) return
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { saveTimer.current = null; void saveNow() }, 800)
  }, [messages, answers, outcomes, attemptByMsg]) // eslint-disable-line react-hooks/exhaustive-deps

  // A failed save retries on its own (e.g. after a network blip).
  useEffect(() => {
    if (!saveFailed) return
    const t = window.setTimeout(() => void saveNow(), 10000)
    return () => window.clearTimeout(t)
  }, [saveFailed]) // eslint-disable-line react-hooks/exhaustive-deps

  // Save on the way out (route change) as well.
  useEffect(() => () => {
    if (saveTimer.current !== null) { window.clearTimeout(saveTimer.current); void saveNow() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.get<ConversationSummary[]>('/rag/conversations')
      .then(r => setConversations(Array.isArray(r.data) ? r.data : []))
      .catch(() => { /* the list is a convenience; chatting still works */ })
      .finally(() => setConversationsLoaded(true))
  }, [])

  const showBlank = () => {
    sessionRef.current += 1
    convIdRef.current = null
    setConvId(null)
    setMessages([])
    setAnswers({}); setAttemptByMsg({}); setOutcomes({}); setStartedAt({})
    setConfirmId(null); setOpenSources({}); setInput('')
    dirtyRef.current = false
  }

  const loadConversation = async (id: string) => {
    await flushSave()
    sessionRef.current += 1
    const session = sessionRef.current
    setConvLoading(true)
    try {
      const { data } = await api.get(`/rag/conversations/${id}`)
      if (session !== sessionRef.current) return
      const state: SavedState = data.state || {}
      hydratingRef.current = true
      convIdRef.current = data.id
      setConvId(data.id)
      setMessages(restorable(data.messages))
      setAnswers(state.answers || {})
      setAttemptByMsg(state.attemptByMsg || {})
      setOutcomes(state.outcomes || {})
      setStartedAt({}); setConfirmId(null); setOpenSources({}); setInput('')
      if (data.course_id) setCourseId(data.course_id)
      requestAnimationFrame(() => {
        const el = scrollRef.current
        if (el) el.scrollTop = el.scrollHeight
      })
    } catch (err) {
      if (session !== sessionRef.current) return
      toast.error(apiErrorMessage(err, 'Could not open this chat'))
      setConversations(prev => prev.filter(c => c.id !== id))
      setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('c'); return next }, { replace: true })
      showBlank()
    } finally {
      if (session === sessionRef.current) setConvLoading(false)
    }
  }

  // The URL (?c=<id>) decides which chat is shown — so refresh, back/forward and
  // shared links all land on the right conversation.
  const urlConv = searchParams.get('c')
  useEffect(() => {
    if (urlConv && urlConv !== convIdRef.current) void loadConversation(urlConv)
    else if (!urlConv && convIdRef.current) { void flushSave().then(showBlank) }
  }, [urlConv]) // eslint-disable-line react-hooks/exhaustive-deps

  const openConversation = (id: string) => {
    setSidebarOpen(false)
    if (id === convIdRef.current) return
    if (busy) { toast('Please wait for the current answer to finish'); return }
    setSearchParams({ c: id })
  }

  const newChat = async () => {
    setSidebarOpen(false)
    if (busy) { toast('Please wait for the current answer to finish'); return }
    await flushSave()
    showBlank()
    if (searchParams.get('c')) setSearchParams({})
    inputRef.current?.focus()
  }

  const renameConversation = async (id: string) => {
    const title = renameValue.trim()
    setRenamingId(null)
    if (!title) return
    const before = conversations
    setConversations(prev => prev.map(c => c.id === id ? { ...c, title } : c))
    try {
      await api.put(`/rag/conversations/${id}`, { title })
    } catch (err) {
      setConversations(before)
      toast.error(apiErrorMessage(err, 'Could not rename this chat'))
    }
  }

  const deleteConversation = async (id: string) => {
    setDeletingId(null)
    try {
      await api.delete(`/rag/conversations/${id}`)
      setConversations(prev => prev.filter(c => c.id !== id))
      if (id === convIdRef.current) {
        if (saveTimer.current !== null) { window.clearTimeout(saveTimer.current); saveTimer.current = null }
        showBlank()
        setSearchParams({})
      }
      toast.success('Chat deleted')
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not delete this chat'))
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void sendChat()
    }
  }

  // ── Render helpers ─────────────────────────────────────────

  const assistantRow = (id: string, children: ReactNode, wide = false) => (
    <div key={id} id={`msg-${id}`} className={`qz-row assistant ${wide ? 'wide' : ''}`}>
      <div className="qz-avatar"><Sparkles size={15} /></div>
      <div className="qz-row-body">{children}</div>
    </div>
  )

  const renderQuizBuilder = (id: string) => {
    const paperCount = paperLookup?.blueprint?.sections.reduce((n, s) => n + s.count, 0)
    return assistantRow(id, (
      <div className="qz-panel">
        <div className="qz-panel-head">
          <div>
            <div className="qz-panel-title"><ListChecks size={18} /> Create a quiz</div>
            <div className="qz-panel-sub"><Book size={13} /> {course ? `${course.name} (${course.code})` : 'No course selected'}</div>
          </div>
          <button className="btn btn-ghost btn-icon" aria-label="Close quiz builder" onClick={() => removeForms('quiz_form')}><X size={18} /></button>
        </div>

        <div className="qz-field">
          <span className="qz-label">Quiz type</span>
          <div className="quiz-kind-switch" role="radiogroup" aria-label="Quiz type">
            {([
              ['', 'Practice quiz', 'Your own settings', ListChecks],
              ['internal', 'Internal paper', "Follows your subject's internal pattern", FileText],
              ['external', 'External paper', "Follows your subject's external pattern", GraduationCap],
            ] as const).map(([value, title, hint, Icon]) => {
              const active = examType === value
              return (
                <button key={value || 'normal'} type="button" role="radio" aria-checked={active}
                  className={`quiz-kind-option ${active ? 'active' : ''}`} onClick={() => setExamType(value)}>
                  <span className="qz-kind-title"><Icon size={15} /> {title}</span>
                  <span className="qz-kind-hint">{hint}</span>
                </button>
              )
            })}
          </div>
        </div>

        {examType && (
          <div className={`paper-preview ${paperLoading ? 'loading' : followsPaper ? 'ok' : 'none'}`}>
            {paperLoading ? (
              <span className="text-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Loader2 size={14} className="spin" /> Checking this subject's {examType} paper pattern…
              </span>
            ) : followsPaper && paperLookup?.blueprint ? (
              <>
                <div className="qz-paper-head">
                  <span className="font-semibold">
                    {examType === 'internal' ? 'Internal' : 'External'} paper
                    {paperLookup.blueprint.total_marks ? ` · ${paperLookup.blueprint.total_marks} marks` : ''}
                    {paperCount ? ` · ${paperCount} questions` : ''}
                  </span>
                  <span className="badge badge-green">
                    {paperLookup.blueprint.source === 'teacher' ? 'Set by your teacher' : 'From past papers'}
                  </span>
                </div>
                <ul className="qz-paper-sections">
                  {paperLookup.blueprint.sections.map((sec, i) => (
                    <li key={i}>
                      <strong>{sec.label}</strong>
                      <span>{sec.attempt < sec.count ? `any ${sec.attempt} of ${sec.count}` : sec.count} × {sec.marks_each} marks · {sec.question_type.replace(/_/g, ' ')}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <span>Your teacher hasn't set an {examType} paper pattern for this subject yet, so you'll get a <strong>practice quiz</strong> with the settings below.</span>
            )}
          </div>
        )}

        <label className="qz-field">
          <span className="qz-label">What should it cover? <span className="qz-optional">optional</span></span>
          <input className="input" placeholder='e.g. "Hadoop architecture" or "only MCQs on MapReduce"'
            value={topicInput} onChange={e => setTopicInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void generateQuiz() } }} />
          <span className="qz-help">Leave empty to cover the whole course. Words like “only MCQs” or “10 short questions” are followed.</span>
        </label>

        {!followsPaper && (
          <>
            <div className="qz-field-row">
              <div className="qz-field">
                <span className="qz-label">Difficulty</span>
                <div className="qz-seg" role="radiogroup" aria-label="Difficulty">
                  {['easy', 'medium', 'hard'].map(d => (
                    <button key={d} type="button" role="radio" aria-checked={difficulty === d}
                      className={difficulty === d ? 'active' : ''} onClick={() => setDifficulty(d)}>
                      {d[0].toUpperCase() + d.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="qz-field">
                <span className="qz-label">Questions</span>
                <div className="qz-stepper">
                  <button type="button" aria-label="Fewer questions" disabled={questionCount <= 1}
                    onClick={() => setQuestionCount(n => Math.max(1, n - 1))}><Minus size={15} /></button>
                  <input type="number" min={1} max={30} value={questionCount} aria-label="Number of questions"
                    onChange={e => setQuestionCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
                  <button type="button" aria-label="More questions" disabled={questionCount >= 30}
                    onClick={() => setQuestionCount(n => Math.min(30, n + 1))}><Plus size={15} /></button>
                </div>
              </div>
            </div>

            <div className="qz-field">
              <span className="qz-label">Question formats</span>
              <div className="qz-chips">
                {QUESTION_FORMATS.map(([qt, label]) => {
                  const on = questionTypes.includes(qt)
                  return (
                    <button key={qt} type="button" aria-pressed={on} className={`qz-chip ${on ? 'on' : ''}`}
                      onClick={() => setQuestionTypes(prev => on ? prev.filter(t => t !== qt) : [...prev, qt])}>
                      {on && <Check size={14} />} {label}
                    </button>
                  )
                })}
              </div>
              {questionTypes.length === 0 && <span className="qz-help error">Pick at least one format.</span>}
            </div>
          </>
        )}

        <div className="qz-panel-foot">
          <span className="qz-help">Usually ready in under 30 seconds. Every question is checked against your notes.</span>
          <button className="btn btn-primary" onClick={() => void generateQuiz()}
            disabled={generating || paperLoading || !courseId || (!followsPaper && questionTypes.length === 0)}>
            <Sparkles size={16} /> {followsPaper ? `Generate ${examType} paper` : 'Generate quiz'}
          </button>
        </div>
      </div>
    ), true)
  }

  const renderMindmapBuilder = (id: string) => assistantRow(id, (
    <div className="qz-panel">
      <div className="qz-panel-head">
        <div>
          <div className="qz-panel-title"><Share2 size={18} /> Create a mind map</div>
          <div className="qz-panel-sub"><Book size={13} /> {course ? `${course.name} (${course.code})` : ''}</div>
        </div>
        <button className="btn btn-ghost btn-icon" aria-label="Close mind map builder" onClick={() => removeForms('mindmap_form')}><X size={18} /></button>
      </div>
      <label className="qz-field">
        <span className="qz-label">Document</span>
        <select className="input" value={selectedDocId} onChange={e => setSelectedDocId(e.target.value)}>
          {mindmapDocs.map(doc => <option key={doc.id} value={doc.id}>{doc.file_name}</option>)}
        </select>
      </label>
      <label className="qz-field">
        <span className="qz-label">Focus <span className="qz-optional">optional</span></span>
        <input className="input" placeholder="e.g. a chapter or key concept" value={mindmapTopic}
          onChange={e => setMindmapTopic(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void generateMindMap() } }} />
      </label>
      <div className="qz-panel-foot">
        <span />
        <button className="btn btn-primary" onClick={() => void generateMindMap()} disabled={generating || !selectedDocId}>
          <Sparkles size={16} /> Generate mind map
        </button>
      </div>
    </div>
  ), true)

  const renderQuestion = (msgId: string, q: GeneratedQuestion, idx: number, outcome?: QuizOutcome) => {
    const submitted = Boolean(outcome)
    const answer = getAnswer(msgId, q.id)
    const result = outcome?.results.find(r => r.question_id === q.id)
    const status = !submitted ? '' : !hasAnswer(answer) ? 'skip'
      : result?.is_correct === true ? 'ok' : result?.is_correct === false ? 'bad' : 'check'
    const sourcesKey = `${msgId}:${q.id}`

    return (
      <div className={`qz-q ${status}`}>
        <div className="qz-q-head">
          <span className="qz-q-num">{idx + 1}</span>
          <p className="qz-q-text">{q.question_text}</p>
          <span className="qz-q-meta">
            {status === 'ok' && <span className="badge badge-green"><CheckCircle2 size={12} /> Correct</span>}
            {status === 'bad' && <span className="badge badge-red"><XCircle size={12} /> Wrong</span>}
            {status === 'check' && <span className="badge badge-yellow"><CircleHelp size={12} /> Self-check</span>}
            {status === 'skip' && <span className="badge badge-gray"><MinusCircle size={12} /> Not answered</span>}
            <span className="qz-marks">{q.marks} {q.marks === 1 ? 'mark' : 'marks'}</span>
          </span>
        </div>

        {q.question_type === 'mcq' && q.options && (
          <div className="qz-options" role="radiogroup" aria-label={`Question ${idx + 1} options`}>
            {q.options.map((opt, oi) => {
              const { letter, text } = splitOption(opt, oi)
              const selected = answer === opt
              const correct = submitted && isMcqCorrect(opt, result?.correct_answer || q.correct_answer)
              const cls = ['qz-opt', selected && 'selected', correct && 'correct', submitted && selected && !correct && 'wrong'].filter(Boolean).join(' ')
              return (
                <button key={oi} type="button" role="radio" aria-checked={selected} className={cls}
                  disabled={submitted} onClick={() => setAnswer(msgId, q.id, opt)}>
                  <span className="qz-opt-letter">{letter}</span>
                  <span className="qz-opt-text">{text}</span>
                  {correct && <CheckCircle2 size={18} className="qz-opt-icon ok" />}
                  {submitted && selected && !correct && <XCircle size={18} className="qz-opt-icon bad" />}
                </button>
              )
            })}
          </div>
        )}

        {q.question_type === 'true_false' && (
          <div className="qz-options two" role="radiogroup" aria-label={`Question ${idx + 1} options`}>
            {['True', 'False'].map(opt => {
              const selected = answer === opt
              const correct = submitted && (result?.correct_answer || q.correct_answer || '').trim().toLowerCase().startsWith(opt.toLowerCase())
              const cls = ['qz-opt', selected && 'selected', correct && 'correct', submitted && selected && !correct && 'wrong'].filter(Boolean).join(' ')
              return (
                <button key={opt} type="button" role="radio" aria-checked={selected} className={cls}
                  disabled={submitted} onClick={() => setAnswer(msgId, q.id, opt)}>
                  <span className="qz-opt-text">{opt}</span>
                  {correct && <CheckCircle2 size={18} className="qz-opt-icon ok" />}
                  {submitted && selected && !correct && <XCircle size={18} className="qz-opt-icon bad" />}
                </button>
              )
            })}
          </div>
        )}

        {(q.question_type === 'short_answer' || q.question_type === 'fill_blank' || q.question_type === 'long_answer') && (
          submitted ? (
            <div className="qz-written">
              <div><span className="qz-label">Your answer</span><p>{hasAnswer(answer) ? answer : <em className="text-muted">Not answered</em>}</p></div>
              <div><span className="qz-label">{q.question_type === 'fill_blank' ? 'Correct answer' : 'Model answer'}</span><p>{cleanStudentText(result?.correct_answer || q.correct_answer)}</p></div>
            </div>
          ) : q.question_type === 'fill_blank' ? (
            <input className="input" placeholder="Your answer" value={answer}
              onChange={e => setAnswer(msgId, q.id, e.target.value)} />
          ) : (
            <textarea className="input qz-textarea" rows={q.question_type === 'long_answer' ? 6 : 3}
              placeholder={q.question_type === 'long_answer' ? 'Write a detailed answer…' : 'Write your answer…'}
              value={answer} onChange={e => setAnswer(msgId, q.id, e.target.value)} />
          )
        )}

        {submitted && q.explanation && (
          <div className="qz-explain"><strong>Explanation</strong> {cleanStudentText(q.explanation)}</div>
        )}

        {q.source_texts && q.source_texts.length > 0 && (
          <div className="qz-sources">
            <button type="button" className="qz-link" aria-expanded={Boolean(openSources[sourcesKey])}
              onClick={() => setOpenSources(prev => ({ ...prev, [sourcesKey]: !prev[sourcesKey] }))}>
              <BookOpen size={13} /> {openSources[sourcesKey] ? 'Hide source' : 'Show source'}
              {openSources[sourcesKey] ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
            {openSources[sourcesKey] && (
              <div className="sources-panel" style={{ marginTop: 8 }}>
                {q.source_texts.map((src, si) => (
                  <div key={si} className="source-chunk" style={{ whiteSpace: 'pre-wrap' }}>{formatSourceText(src)}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const renderQuiz = (msg: Extract<ChatMessage, { kind: 'quiz' }>) => {
    const questions = msg.set.questions || []
    const outcome = outcomes[msg.id]
    const submitted = Boolean(outcome)
    const answered = questions.filter(q => hasAnswer(getAnswer(msg.id, q.id))).length
    const pctAnswered = questions.length ? Math.round((answered / questions.length) * 100) : 0
    const cfg = msg.set.generation_config || {}
    const sections: any[] = cfg.sections || []
    const followed = Boolean(cfg.follows_paper_style)

    return assistantRow(msg.id, (
      <div className="qz-quiz">
        <div className="qz-quiz-head">
          <div style={{ minWidth: 0 }}>
            <div className="qz-panel-title">{followed ? <FileText size={18} /> : <ListChecks size={18} />} {quizTitle(msg.set)}</div>
            <div className="qz-panel-sub">
              {questions.length} questions
              {followed && msg.set.total_marks ? ` · ${msg.set.total_marks} marks` : ''}
              {!followed && msg.set.difficulty ? ` · ${msg.set.difficulty[0].toUpperCase()}${msg.set.difficulty.slice(1)}` : ''}
              {msg.set.topic_tags?.length ? ` · ${msg.set.topic_tags.join(', ')}` : ''}
            </div>
          </div>
          {!submitted && <span className="qz-count">{answered}/{questions.length}</span>}
        </div>

        <div className="qz-questions">
          {questions.map((q, idx) => {
            const sec = sections.find(s => s.label && s.label === q.section)
            const newSection = Boolean(q.section && sec && (idx === 0 || questions[idx - 1].section !== q.section))
            return (
              <Fragment key={q.id}>
                {newSection && (
                  <div className="quiz-section-header">
                    <span className="font-semibold">{q.section}</span>
                    <span className="text-muted">
                      {sec.attempt < sec.count ? `Answer any ${sec.attempt} of ${sec.count}` : `Answer all ${sec.count}`}
                      {' · '}{sec.marks_each} {sec.marks_each === 1 ? 'mark' : 'marks'} each
                    </span>
                  </div>
                )}
                {renderQuestion(msg.id, q, idx, outcome)}
              </Fragment>
            )
          })}
        </div>

        {!submitted && questions.length > 0 && (
          <div className="qz-footer">
            <div className="qz-progress">
              <div className="qz-progress-bar"><span style={{ width: `${pctAnswered}%` }} /></div>
              <span className="qz-help">{answered} of {questions.length} answered</span>
            </div>
            {confirmId === msg.id ? (
              <div className="qz-confirm">
                <span>{questions.length - answered} unanswered. Submit anyway?</span>
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirmId(null)}>Keep answering</button>
                <button className="btn btn-primary btn-sm" onClick={() => void submitQuiz(msg, true)}>Submit</button>
              </div>
            ) : (
              <button className="btn btn-primary" disabled={submittingId === msg.id} onClick={() => void submitQuiz(msg)}>
                {submittingId === msg.id ? <><Loader2 size={16} className="spin" /> Submitting…</> : <><Send size={16} /> Submit quiz</>}
              </button>
            )}
          </div>
        )}

        {outcome && <QuizResult id={`result-${msg.id}`} outcome={outcome} questions={questions}
          answers={answers[msg.id] || {}}
          onRetake={() => void retakeSet(msg.set.id)}
          onNew={() => openQuizForm()}
          onHistory={() => navigate(`/quiz/history/${msg.set.id}`)} />}
      </div>
    ), true)
  }

  const renderMessage = (msg: ChatMessage) => {
    switch (msg.kind) {
      case 'typing':
        return assistantRow(msg.id, msg.task === 'quiz' && generating ? (
          <div className="qz-bubble qz-working">
            <Loader2 size={18} className="spin" />
            <div>
              <div className="font-semibold">{generationStage(genSeconds)}</div>
              <div className="qz-help">Usually under 30 seconds · {mmss(genSeconds)} elapsed</div>
            </div>
          </div>
        ) : (
          <div className="qz-bubble qz-typing" aria-label="Thinking"><span /><span /><span /></div>
        ))

      case 'text':
        if (msg.role === 'user') {
          return (
            <div key={msg.id} id={`msg-${msg.id}`} className="qz-row user">
              <div className="qz-bubble user">{msg.text}</div>
            </div>
          )
        }
        return assistantRow(msg.id, (
          <div className="qz-bubble assistant">
            <MarkdownRenderer content={msg.text} />
            {msg.sources && msg.sources.length > 0 && (
              <details className="qz-cited">
                <summary><BookOpen size={13} /> From your course material ({msg.sources.length})</summary>
                <div className="sources-panel">
                  {msg.sources.map((src, i) => (
                    <div key={i} className="source-chunk" style={{ whiteSpace: 'pre-wrap' }}>{formatSourceText(src as any)}</div>
                  ))}
                </div>
              </details>
            )}
            <button type="button" className="qz-copy" aria-label="Copy answer" title="Copy"
              onClick={() => { void navigator.clipboard.writeText(msg.text); toast.success('Copied') }}>
              <Copy size={14} />
            </button>
          </div>
        ))

      case 'quiz_form':
        return renderQuizBuilder(msg.id)

      case 'mindmap_form':
        return renderMindmapBuilder(msg.id)

      case 'quiz':
        return renderQuiz(msg)

      case 'mindmap': {
        const mmRef = mindmapRef(msg.id)
        return assistantRow(msg.id, (
          <div className="qz-panel">
            <div className="qz-panel-head">
              <div style={{ minWidth: 0 }}>
                <div className="qz-panel-title"><Share2 size={18} /> {msg.title || 'Mind map'}</div>
                <div className="qz-panel-sub">From {msg.documentName}</div>
              </div>
              <button className="btn btn-ghost btn-icon" onClick={() => mmRef.current?.openFullscreen()}
                aria-label="Open mind map full screen" title="Full screen"><Maximize2 size={17} /></button>
            </div>
            <MindmapView ref={mmRef} rootNode={msg.tree} hideInlineExpand />
          </div>
        ), true)
      }
    }
  }

  // ── Layout ─────────────────────────────────────────────────

  return (
    <div className="qz-shell">
      <header className="qz-header">
        <div className="qz-title">
          <button className="btn btn-ghost btn-icon qz-side-toggle" onClick={() => setSidebarOpen(o => !o)}
            aria-label="Show chats" title="Chats"><PanelLeft size={18} /></button>
          <div className="qz-title-icon"><Sparkles size={20} /></div>
          <div style={{ minWidth: 0 }}>
            <h1>Quiz Generation</h1>
            <p>Ask questions and practise with quizzes made from your course material</p>
          </div>
        </div>
        <div className="qz-actions">
          <label className="qz-course" title="Course">
            <Book size={15} />
            <select value={courseId} onChange={e => setCourseId(e.target.value)} aria-label="Course">
              {courses.length === 0 && <option value="">No courses</option>}
              {courses.map(c => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
            </select>
            <ChevronDown size={14} className="qz-course-caret" />
          </label>
          <button className="btn btn-primary btn-sm" onClick={() => openQuizForm()} disabled={generating}>
            <Plus size={16} /> <span>New quiz</span>
          </button>
          <button className="btn btn-secondary btn-sm qz-collapse" onClick={() => void openMindMapForm()} disabled={busy} title="Mind map">
            <Share2 size={15} /> <span>Mind map</span>
          </button>
          <button className="btn btn-secondary btn-sm qz-collapse" onClick={() => navigate('/quiz/history')} title="Quiz history">
            <History size={15} /> <span>History</span>
          </button>
        </div>
      </header>

      <div className="qz-body">
      {sidebarOpen && <div className="qz-side-scrim" onClick={() => setSidebarOpen(false)} />}
      <aside className={`qz-sidebar ${sidebarOpen ? 'open' : ''} ${sidebarCollapsed ? 'collapsed' : ''}`} aria-label="Your chats">
        <div className="qz-side-rail">
          <button className="btn btn-ghost btn-icon" onClick={toggleCollapsed} aria-label="Expand chats" title="Expand chats">
            <PanelLeftOpen size={18} />
          </button>
          <button className="btn btn-primary btn-icon" onClick={() => void newChat()} disabled={busy} aria-label="New chat" title="New chat">
            <SquarePen size={16} />
          </button>
        </div>
        <div className="qz-side-head">
          <button className="btn btn-primary qz-side-new" onClick={() => void newChat()} disabled={busy}>
            <SquarePen size={16} /> New chat
          </button>
          <button className="btn btn-ghost btn-icon qz-side-collapse" onClick={toggleCollapsed} aria-label="Collapse chats" title="Collapse chats">
            <PanelLeftClose size={18} />
          </button>
          <button className="btn btn-ghost btn-icon qz-side-close" onClick={() => setSidebarOpen(false)} aria-label="Close chats"><X size={18} /></button>
        </div>
        <div className="qz-side-list">
          {!conversationsLoaded ? (
            [1, 2, 3, 4].map(i => <div key={i} className="skeleton" style={{ height: 34, margin: '6px 4px' }} />)
          ) : conversations.length === 0 ? (
            <div className="qz-side-empty">
              <MessageSquare size={22} />
              <span>Your chats are saved here automatically. Open one any time to continue.</span>
            </div>
          ) : groupConversations(conversations).map(group => (
            <div key={group.label} className="qz-side-group">
              <div className="qz-side-group-label">{group.label}</div>
              {group.items.map(c => (
                <div key={c.id} className={`qz-side-item ${c.id === convId ? 'active' : ''}`}>
                  {renamingId === c.id ? (
                    <input className="qz-side-rename" autoFocus value={renameValue} maxLength={120}
                      onFocus={e => e.currentTarget.select()}
                      aria-label="Chat name"
                      onChange={e => setRenameValue(e.target.value)}
                      onBlur={() => void renameConversation(c.id)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); void renameConversation(c.id) }
                        if (e.key === 'Escape') setRenamingId(null)
                      }} />
                  ) : deletingId === c.id ? (
                    <div className="qz-side-confirm">
                      <span>Delete this chat?</span>
                      <button className="qz-side-yes" onClick={() => void deleteConversation(c.id)}>Delete</button>
                      <button className="qz-side-no" onClick={() => setDeletingId(null)}>Cancel</button>
                    </div>
                  ) : (
                    <>
                      <button className="qz-side-open" onClick={() => openConversation(c.id)} title={c.title}>
                        <span className="qz-side-title">{c.title}</span>
                        {c.course_code && <span className="qz-side-meta">{c.course_code}</span>}
                      </button>
                      <span className="qz-side-actions">
                        <button aria-label={`Rename ${c.title}`} title="Rename"
                          onClick={() => { setRenamingId(c.id); setRenameValue(c.title); setDeletingId(null) }}><Pencil size={13} /></button>
                        <button aria-label={`Delete ${c.title}`} title="Delete"
                          onClick={() => { setDeletingId(c.id); setRenamingId(null) }}><Trash2 size={13} /></button>
                      </span>
                    </>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </aside>

      <div className="qz-window">
        {saveFailed && (
          <div className="qz-save-warn"><CloudOff size={14} /> This chat couldn't be saved — check your connection. It will retry automatically.</div>
        )}
        <div className="qz-messages" ref={scrollRef}>
          {convLoading ? (
            <div className="qz-loading"><Loader2 size={22} className="spin" /> Opening chat…</div>
          ) : messages.length === 0 ? (
            <div className="qz-welcome">
              <div className="qz-welcome-icon"><Sparkles size={26} /></div>
              <h2>What would you like to do?</h2>
              <p>{course ? <>Everything is based on <strong>{course.name}</strong> material uploaded by your teacher.</> : 'Choose a course to get started.'}</p>
              <div className="qz-start-grid">
                <StartCard icon={<ListChecks size={20} />} title="Practice quiz" text="Pick the topic, difficulty and question formats" onClick={() => openQuizForm({ examType: '' })} />
                <StartCard icon={<FileText size={20} />} title="Internal exam practice" text="A paper in your subject's internal pattern" onClick={() => openQuizForm({ examType: 'internal' })} />
                <StartCard icon={<GraduationCap size={20} />} title="External exam practice" text="A paper in your subject's external pattern" onClick={() => openQuizForm({ examType: 'external' })} />
                <StartCard icon={<Share2 size={20} />} title="Mind map" text="See a document's topics at a glance" onClick={() => void openMindMapForm()} />
              </div>
              <div className="qz-examples">
                <span className="qz-help"><MessageCircleQuestion size={14} /> Or ask anything:</span>
                {EXAMPLE_PROMPTS.map(p => (
                  <button key={p} className="qz-example" onClick={() => void sendChat(p)} disabled={busy || !courseId}>{p}</button>
                ))}
              </div>
            </div>
          ) : messages.map(renderMessage)}
        </div>

        <div className="qz-composer">
          <div className="qz-input-wrap">
            <textarea ref={inputRef} rows={1} value={input} disabled={busy}
              placeholder={busy ? 'Working on it…' : 'Ask anything, or say “quiz me”…'}
              onChange={e => setInput(e.target.value)} onKeyDown={onKeyDown} aria-label="Message" />
            <button className="btn btn-primary btn-icon qz-send" onClick={() => void sendChat()}
              disabled={busy || !input.trim()} aria-label="Send" title="Send">
              {busy ? <Loader2 size={18} className="spin" /> : <Send size={18} />}
            </button>
          </div>
          <div className="qz-hint">Enter to send · Shift + Enter for a new line · Chats are saved automatically</div>
        </div>
      </div>
      </div>
    </div>
  )
}

// ── Small components ─────────────────────────────────────────

function StartCard({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button type="button" className="qz-start" onClick={onClick}>
      <span className="qz-start-icon">{icon}</span>
      <span className="qz-start-title">{title}</span>
      <span className="qz-start-text">{text}</span>
    </button>
  )
}

function QuizResult({ id, outcome, questions, answers, onRetake, onNew, onHistory }: {
  id: string
  outcome: QuizOutcome
  questions: GeneratedQuestion[]
  answers: Record<string, string>
  onRetake: () => void
  onNew: () => void
  onHistory: () => void
}) {
  const byId = new Map(outcome.results.map(r => [r.question_id, r]))
  let correct = 0, wrong = 0, skipped = 0, selfCheck = 0
  for (const q of questions) {
    const r = byId.get(q.id)
    if (!hasAnswer(answers[q.id])) skipped++
    else if (r?.is_correct === true) correct++
    else if (r?.is_correct === false) wrong++
    else selfCheck++
  }
  const pct = outcome.autoTotal ? Math.round((outcome.score / outcome.autoTotal) * 100) : null
  const headline = pct === null ? 'Submitted — compare with the model answers'
    : pct >= 80 ? 'Excellent work!' : pct >= 50 ? 'Good effort' : 'Keep practising'

  return (
    <div id={id} className="qz-result">
      <div className="qz-ring" style={{ ['--pct' as string]: pct ?? 0 }}>
        {pct === null ? <Trophy size={26} /> : <span>{pct}%</span>}
      </div>
      <div className="qz-result-body">
        <h3>{headline}</h3>
        {pct !== null && <p className="qz-help">{outcome.score} / {outcome.autoTotal} marks on auto-marked questions</p>}
        <div className="run-stats" style={{ marginTop: 8 }}>
          <span className="run-stat ok"><CheckCircle2 size={15} /> {correct} correct</span>
          <span className="run-stat bad"><XCircle size={15} /> {wrong} wrong</span>
          {selfCheck > 0 && <span className="run-stat"><CircleHelp size={15} /> {selfCheck} to self-check</span>}
          {skipped > 0 && <span className="run-stat"><MinusCircle size={15} /> {skipped} not answered</span>}
        </div>
      </div>
      <div className="qz-result-actions">
        <button className="btn btn-primary btn-sm" onClick={onNew}><Plus size={15} /> New quiz</button>
        <button className="btn btn-secondary btn-sm" onClick={onRetake}><RotateCcw size={15} /> Retake</button>
        <button className="btn btn-ghost btn-sm" onClick={onHistory}><History size={15} /> View in history</button>
      </div>
    </div>
  )
}
