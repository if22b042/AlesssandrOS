export interface CisSessions {
  present: number
  excused: number
  absent: number
}
export interface CisCourse {
  name: string
  lvId: number
  /** The course's Moodle id (from its CIS menu); links it to the Umberto subject folder. */
  moodleId: number | null
  /** Credits; null if CIS gave none. */
  ects: number | null
  /** Attendance in percent. */
  attendance: number
  /** Class sessions by status; null if CIS listed none. */
  sessions: CisSessions | null
  /** Grading criteria from the course info: the parts of the grade (CIS gives no weights). */
  assessment: string[]
  /** The course's attendance rule as written, and the minimum percent in it. */
  attendanceRule: string | null
  minAttendance: number | null
}
export interface CisStudy {
  semester: string
  courses: CisCourse[]
}
