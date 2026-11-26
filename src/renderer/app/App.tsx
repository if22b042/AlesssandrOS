import { Home } from '../home/Home'

/** Router placeholder: later bundles add their screens (orazio B5b, rituals B7b, command B8a). */
export type RouteId = 'home' | 'orazio' | 'rituals' | 'command'

const route: RouteId = 'home'

export function App() {
  return route === 'home' ? <Home /> : <main data-route={route}>AlessandrOS</main>
}
