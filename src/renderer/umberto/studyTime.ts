import { useEffect } from 'react'
import { shouldCount, type StudySurface } from '../../shared/umberto'

const INPUT_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const

/** Reports one studied minute at a time while the screen is visible and in use. Tito is not involved. */
export function useStudyTicker(course: string | null, surface: StudySurface): void {
  useEffect(() => {
    if (course === null) return
    let lastInput = Date.now()
    const touched = (): void => {
      lastInput = Date.now()
    }
    for (const name of INPUT_EVENTS) window.addEventListener(name, touched, { capture: true, passive: true })
    const timer = window.setInterval(() => {
      if (!shouldCount(Date.now(), lastInput, document.visibilityState === 'visible')) return
      void window.aos.invoke('umberto:study-tick', { course, surface }).catch(() => {})
    }, 60_000)
    return () => {
      window.clearInterval(timer)
      for (const name of INPUT_EVENTS) window.removeEventListener(name, touched, { capture: true })
    }
  }, [course, surface])
}
