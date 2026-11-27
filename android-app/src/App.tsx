import { useState } from 'react'
import { Capture } from './screens/Capture'
import { Pair } from './screens/Pair'
import { Thoughts } from './screens/Thoughts'
import { Today } from './screens/Today'
import { Workout } from './screens/Workout'
import { AppProvider } from './state'

const TABS = [
  { id: 'today', label: 'Today' },
  { id: 'capture', label: 'Capture' },
  { id: 'thoughts', label: 'Thoughts' },
  { id: 'workout', label: 'Workout' },
  { id: 'pair', label: 'Pair' },
] as const
type Tab = (typeof TABS)[number]['id']

export function App() {
  const [tab, setTab] = useState<Tab>('today')
  return (
    <AppProvider>
      <main className="page">
        {tab === 'today' ? <Today goTo={setTab} /> : null}
        {tab === 'capture' ? <Capture /> : null}
        {tab === 'thoughts' ? <Thoughts /> : null}
        {tab === 'workout' ? <Workout /> : null}
        {tab === 'pair' ? <Pair /> : null}
      </main>
      <nav className="tabs" aria-label="Screens">
        {TABS.map((t) => (
          <button key={t.id} type="button" className="tab" aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
    </AppProvider>
  )
}
