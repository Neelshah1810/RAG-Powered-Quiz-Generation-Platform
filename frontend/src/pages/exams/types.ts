export interface ExamSettings {
  require_fullscreen: boolean; require_camera: boolean; require_face: boolean; detect_objects: boolean
  block_copy_paste: boolean; shuffle_questions: boolean; shuffle_options: boolean
  max_violations: number; max_flags: number; auto_release: boolean; require_completion: boolean
}
export type QuestionType = 'mcq' | 'multi' | 'true_false' | 'short' | 'long' | 'coding'
export const TYPE_LABEL: Record<QuestionType, string> = {
  mcq: 'Multiple choice', multi: 'Several correct', true_false: 'True / False', short: 'Short answer', long: 'Long answer', coding: 'Coding',
}
export type AttemptStatus = 'in_progress' | 'submitted' | 'terminated' | 'graded'
export interface Answer { choice?: number[]; text?: string; code?: string }

// ── Student ──────────────────────────────────────────────────
export interface AttemptSummary {
  id: string; status: AttemptStatus; violations: number; end_reason: string | null; submitted_at: string | null
  result: { score: number; max_score: number; percent: number; passed: boolean } | null
}
export interface MyExam {
  id: string; title: string; instructions: string | null; duration_minutes: number; starts_at: string; ends_at: string
  pass_percent: number; course_name: string; settings: ExamSettings; question_count: number; total_marks: number
  exam_code: string; attempt: AttemptSummary | null
}
export interface SheetQuestion {
  id: string; type: QuestionType; prompt: string; options: { id: number; text: string }[]; marks: number; negative_marks: number
  language?: 'python' | 'javascript'; starter_code?: string; tests?: { input: string; expected: string }[]; hidden_tests?: number
}
export interface Sheet {
  exam: { id: string; title: string; settings: ExamSettings }
  attempt: AttemptSummary & { token: string }
  seconds_left: number; questions: SheetQuestion[]; answers: Record<string, Answer>
}
export interface AttemptState { status: AttemptStatus; violations: number; end_reason: string | null; max_violations: number; seconds_left: number }

// ── Staff ────────────────────────────────────────────────────
export interface CodeTest { input: string; expected: string; hidden: boolean }
export interface Question {
  id?: string; type: QuestionType; prompt: string; options: string[]; correct: number[]; model_answer: string | null
  marks: number; negative_marks: number
  config: { language?: 'python' | 'javascript'; starter_code?: string; tests?: CodeTest[] }
}
export interface Exam {
  id: string; course_id: string | null; learning_course_id: string | null; course_name: string; title: string; instructions: string | null
  duration_minutes: number; starts_at: string; ends_at: string; pass_percent: number; settings: ExamSettings
  status: 'draft' | 'published'; results_released: boolean; questions: Question[]
  question_count?: number; total_marks?: number; attempts?: number; in_progress?: number; to_mark?: number
}
