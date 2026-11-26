import { useEffect, useState } from 'react'
import { Home } from '../home/Home'
import { destinationForShortcut, DESTINATIONS, SETTINGS_ROUTE } from '../lib/routes'
import { Settings } from '../settings/Settings'
import { Dock } from './Dock'
import { Placeholder } from './Placeholder'
import { navigate, useRoute } from './useRoute'
import './shell.css'

export function App() {
  const route = useRoute()
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        return
      }
      if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return
      const id = destinationForShortcut(e.key)
      if (id === undefined) return
      e.preventDefault()
      navigate(id)
      setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const destination = DESTINATIONS.find((d) => d.id === route)
  const title = route === SETTINGS_ROUTE ? 'Settings' : (destination?.name ?? 'Home')

  return (
    <div className="shell">
      <header className="topbar">
        <button
          type="button"
          className="menu-button"
          aria-expanded={menuOpen}
          aria-controls="dock"
          onClick={() => setMenuOpen((open) => !open)}
        >
          Menu
        </button>
        <p className="topbar-title">{title}</p>
      </header>
      <Dock route={route} open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      <main className="screen" id="main">
        {route === 'home' ? (
          <Home />
        ) : route === SETTINGS_ROUTE ? (
          <Settings />
        ) : destination ? (
          <Placeholder destination={destination} />
        ) : null}
      </main>
    </div>
  )
}
