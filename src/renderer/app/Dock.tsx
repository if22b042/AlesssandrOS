import { DESTINATIONS, SEARCH_ROUTE, SETTINGS_ROUTE, shortcutKeyFor } from '../lib/routes'

export interface DockProps {
  route: string
  open: boolean
  onNavigate: () => void
}

/** Left sidebar of personas; under 60rem it becomes the sheet behind the top menu button. */
export function Dock({ route, open, onNavigate }: DockProps) {
  return (
    <nav id="dock" className="dock" aria-label="Personas" data-open={open || undefined}>
      <p className="dock-brand">AlessandrOS</p>
      <a
        href={`#${SEARCH_ROUTE}`}
        className="dock-search"
        aria-current={route === SEARCH_ROUTE ? 'page' : undefined}
        onClick={onNavigate}
      >
        <span>Search</span>
      </a>
      <ul className="dock-list">
        {DESTINATIONS.map((d, index) => {
          const key = shortcutKeyFor(index)
          return (
            <li key={d.id}>
              <a
                href={`#${d.id}`}
                className="dock-link"
                aria-current={route === d.id ? 'page' : undefined}
                aria-keyshortcuts={key ? `Control+${key}` : undefined}
                onClick={onNavigate}
              >
                <span className="dock-name">{d.name}</span>
                <span className="dock-role">{d.role}</span>
                {key ? <kbd className="dock-key" aria-hidden="true">{`Ctrl ${key}`}</kbd> : null}
              </a>
            </li>
          )
        })}
      </ul>
      <a
        href={`#${SETTINGS_ROUTE}`}
        className="dock-link dock-settings"
        aria-current={route === SETTINGS_ROUTE ? 'page' : undefined}
        onClick={onNavigate}
      >
        <span className="dock-name">Settings</span>
      </a>
    </nav>
  )
}
