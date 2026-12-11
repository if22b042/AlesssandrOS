import { useCallback, useEffect, useState } from 'react'
import type { MoodleStatus } from '../../main/wiring/types'
import type { CoursesResponse, ExamInfo, SubjectSummary, SubjectView, UniFile } from '../../main/umberto/types'

export type Load<T> = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ready'; data: T }

const message = (e: unknown): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

/** Runs a request on mount and whenever `key` or the returned `reload` changes. */
function useRequest<T>(run: () => Promise<T>, key: string): { load: Load<T>; reload: () => void } {
  const [load, setLoad] = useState<Load<T>>({ state: 'loading' })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let active = true
    run().then(
      (data) => active && setLoad({ state: 'ready', data }),
      (e: unknown) => active && setLoad({ state: 'error', error: message(e) }),
    )
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the request's inputs
  }, [key, tick])
  const reload = useCallback(() => setTick((n) => n + 1), [])
  return { load, reload }
}

export function useCourses() {
  return useRequest<CoursesResponse>(() => window.aos.invoke('umberto:courses'), 'courses')
}

export function useFiles(course: string | null, nonce = 0) {
  return useRequest<UniFile[]>(() => (course === null ? Promise.resolve([]) : window.aos.invoke('umberto:files', { course })), `${course ?? ''}|${nonce}`)
}

export function useSubjects(nonce = 0) {
  return useRequest<SubjectSummary[]>(() => window.aos.invoke('umberto:subjects'), `subjects|${nonce}`)
}

export function useSubject(course: string, nonce = 0) {
  return useRequest<SubjectView>(() => window.aos.invoke('umberto:subject', { course }), `subject|${course}|${nonce}`)
}

export function useExamInfo(course: string) {
  return useRequest<ExamInfo>(() => window.aos.invoke('umberto:exam-info', { course }), `exam-info|${course}`)
}

/** Moodle status; polls every 3 s while a sync is running. */
export function useMoodle() {
  const { load, reload } = useRequest<MoodleStatus>(() => window.aos.invoke('moodle:status'), 'moodle')
  const syncing = load.state === 'ready' && load.data.syncing
  useEffect(() => {
    if (!syncing) return
    const t = window.setInterval(reload, 3000)
    return () => window.clearInterval(t)
  }, [syncing, reload])
  return { load, reload }
}

export { message as errorMessage }
