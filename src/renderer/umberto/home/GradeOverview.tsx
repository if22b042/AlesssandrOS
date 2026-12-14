import { useEffect, useState } from 'react'
import type { SubjectSummary } from '../../../main/umberto/types'
import { gradedAverage, gradeFromPercent, gradeOverview, type OverviewRow } from '../../../shared/umberto'
import './home.css'

/** All current subjects: average of what is graded, weighted by ECTS. Courses without credits or results are listed but not counted. */
export function GradeOverview({ subjects, refreshKey }: { subjects: SubjectSummary[]; refreshKey: number }) {
  const [rows, setRows] = useState<OverviewRow[] | null>(null)
  const key = subjects.map((s) => s.course).join('|')

  useEffect(() => {
    let active = true
    Promise.all(
      subjects.map(async (s): Promise<OverviewRow> => {
        const { setup } = await window.aos.invoke('umberto:grades', { course: s.course })
        const percent = gradedAverage(setup)
        return { course: s.course, name: s.name, percent, grade: percent === null ? null : gradeFromPercent(percent, setup.thresholds), ects: setup.ects ?? null }
      }),
    ).then(
      (r) => active && setRows(r),
      () => active && setRows([]),
    )
    return () => {
      active = false
    }
  }, [key, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps -- `subjects` is summarised by `key`

  if (rows === null || rows.length === 0) return null
  const { average, counted, ects } = gradeOverview(rows)
  return (
    <section className="sj-section" aria-labelledby="hm-grades-h">
      <h2 id="hm-grades-h">Grades</h2>
      <p>{average === null ? 'No course has both a graded part and ECTS credits yet.' : `Average ${average.toFixed(2)}, weighted over ${counted} course${counted === 1 ? '' : 's'} and ${ects} ECTS`}</p>
      <ul className="sj-list">
        {rows.map((r) => (
          <li key={r.course} className="sj-row">
            <span className="sj-row-name">{r.name}</span>
            <span className="umb-note">
              {r.percent === null ? 'Nothing graded yet' : `Grade ${r.grade}, ${r.percent}% of what is graded`}
              {r.ects === null ? ', ECTS missing' : `, ${r.ects} ECTS`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
