/** Router placeholder: later bundles add their screens (home B3, orazio B5b, rituals B7b, command B8a). */
export type RouteId = 'home' | 'orazio' | 'rituals' | 'command'

const route: RouteId = 'home'

export function App() {
  return <main data-route={route}>AlessandrOS</main>
}
