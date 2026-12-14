import { useEffect, useState } from 'react'
import { Carmine } from '../carmine'
import { Claudio } from '../claudio'
import { AskClaudio } from '../claudio/AskClaudio'
import { Search } from '../command'
import { Emilio } from '../emilio'
import { Giacomo } from '../giacomo'
import { Fabio } from '../fabio'
import { Filippo } from '../filippo'
import { History } from '../history'
import { Home } from '../home/Home'
import { Matteo } from '../matteo'
import { Orazio } from '../orazio'
import { destinationForShortcut, DESTINATIONS, NUDGE_ROUTE, SEARCH_ROUTE, SETTINGS_ROUTE, FILIPPO_ROUTE, HISTORY_ROUTE } from '../lib/routes'
import { Rituals, useMorningAutoOpen } from '../rituals'
import { Umberto } from '../umberto'
import { Nudge, Tito } from '../tito'
import { Settings } from '../settings/Settings'
import { ContextMenuHost } from '../ui'
import { Dock } from './Dock'
import { Placeholder } from './Placeholder'
import { ScreenBoundary } from './ScreenBoundary'
import { navigate, useRoute } from './useRoute'
import './shell.css'

export function App() {
  const route = useRoute()
  const [menuOpen, setMenuOpen] = useState(false)
  useMorningAutoOpen()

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
  const title = route === SETTINGS_ROUTE ? 'Settings' : route === SEARCH_ROUTE ? 'Search' : route === FILIPPO_ROUTE ? 'Filippo' : route === HISTORY_ROUTE ? 'History' : (destination?.name ?? 'Home')

  if (route === NUDGE_ROUTE) return <Nudge />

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
        <ScreenBoundary key={route}>
        {route === 'home' ? (
          <Home />
        ) : route === 'orazio' ? (
          <Orazio />
        ) : route === SETTINGS_ROUTE ? (
          <Settings />
        ) : route === SEARCH_ROUTE ? (
          <Search />
        ) : route === 'carmine' ? (
          <Carmine />
        ) : route === 'alessandro' ? (
          <Rituals />
        ) : route === 'tito' ? (
          <Tito />
        ) : route === 'umberto' ? (
          <Umberto />
        ) : route === 'fabio' ? (
          <Fabio />
        ) : route === FILIPPO_ROUTE ? (
          <Filippo />
        ) : route === HISTORY_ROUTE ? (
          <History />
        ) : route === 'giacomo' ? (
          <Giacomo />
        ) : route === 'emilio' ? (
          <Emilio />
        ) : route === 'matteo' ? (
          <Matteo />
        ) : route === 'claudio' ? (
          <Claudio />
        ) : destination ? (
          <Placeholder destination={destination} />
        ) : null}
        </ScreenBoundary>
      </main>
      <ContextMenuHost />
      <AskClaudio />
    </div>
  )
}
