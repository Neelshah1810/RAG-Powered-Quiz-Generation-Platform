export interface QuizQuestion { prompt: string; options: string[]; correct?: number; explanation?: string | null }
export interface Lesson {
  id: string; module: string; position: number; title: string; kind: 'text' | 'video' | 'link' | 'quiz'
  content: string | null; url: string | null; quiz: QuizQuestion[]; pass_percent: number; duration_minutes: number | null; done: boolean; score: number | null
}
export interface Enrollment {
  progress_percent: number; completed_at: string | null; certificate_url: string | null
  review_status: 'none' | 'pending' | 'approved' | 'rejected'; review_note: string | null; last_activity_at: string | null
}
export interface LearningCourse {
  id: string; title: string; summary: string | null; category: string | null; level: 'beginner' | 'intermediate' | 'advanced'
  kind: 'internal' | 'external'; provider: string | null; external_url: string | null; course_id: string | null; class_name?: string | null
  estimated_hours: number | null; banner_color: string; status: 'draft' | 'published'; can_manage: boolean; enrollment: Enrollment | null
  lesson_count?: number; learner_count?: number; to_review?: number
  lessons?: Lesson[]; exams?: { id: string; title: string; starts_at: string; ends_at: string; status: string }[]
}
