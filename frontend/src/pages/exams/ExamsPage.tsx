import { useAuth } from '@/contexts/useAuth'
import StudentExams from './StudentExams'
import StaffExams from './StaffExams'

export default function ExamsPage() {
  const { user } = useAuth()
  return user?.role === 'student' ? <StudentExams /> : <StaffExams />
}
