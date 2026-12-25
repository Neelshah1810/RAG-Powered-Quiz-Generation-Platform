import { useAuth } from '@/contexts/useAuth'
import StudentAttendance from './StudentAttendance'
import StaffAttendance from './StaffAttendance'

export default function AttendancePage() {
  const { user } = useAuth()
  return user?.role === 'student' ? <StudentAttendance /> : <StaffAttendance />
}
