import { useSyncExternalStore } from 'react'
import { ExerciseProgress } from './ExerciseProgress'
import { LiftingEntry } from './LiftingEntry'
import { Log } from './Log'
import { parseCarmineRoute, type CarmineRoute } from './model'
import { RunningEntry } from './RunningEntry'
import { RunningProgress } from './RunningProgress'
import './carmine.css'

function subscribe(callback: () => void): () => void {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

function useCarmineHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash)
}

const TABS: readonly { id: string; label: string; href: string; views: CarmineRoute['view'][] }[] = [
  { id: 'log', label: 'Log', href: '#carmine/log', views: ['log', 'new-lifting', 'new-running'] },
  { id: 'lifting', label: 'Lifting progress', href: '#carmine/exercise/', views: ['exercise'] },
  { id: 'running', label: 'Running progress', href: '#carmine/running', views: ['running'] },
]

export function Carmine() {
  const route = parseCarmineRoute(useCarmineHash())
  return (
    <div className="carmine">
      <nav className="carmine-tabs" aria-label="Carmine">
        {TABS.map((tab) => (
          <a
            key={tab.id}
            href={tab.href}
            className="carmine-tab"
            aria-current={tab.views.includes(route.view) ? 'page' : undefined}
          >
            {tab.label}
          </a>
        ))}
      </nav>
      {route.view === 'log' ? (
        <Log key={route.workoutId ?? ''} openId={route.workoutId} />
      ) : route.view === 'new-lifting' ? (
        <LiftingEntry />
      ) : route.view === 'new-running' ? (
        <RunningEntry />
      ) : route.view === 'exercise' ? (
        <ExerciseProgress exercise={route.exercise} />
      ) : (
        <RunningProgress />
      )}
    </div>
  )
}
