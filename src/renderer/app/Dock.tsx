import { DESTINATIONS, SETTINGS_ROUTE } from '../lib/routes'

export interface DockProps {
  route: string
  open: boolean
  onNavigate: () => void
}

/** Left dock of personas; under 60rem it becomes the panel behind the top menu button. */
export function Dock({ route, open, onNavigate }: DockProps) {
  return (
    <nav id="dock" className="dock" aria-label="Personas" data-open={open || undefined}>
      <p className="dock-brand">AlessandrOS</p>
      <ul className="dock-list">
        {DESTINATIONS.map((d, index) => (
          <li key={d.id}>
            <a
              href={`#${d.id}`}
              className="dock-link"
              aria-current={route === d.id ? 'page' : undefined}
              aria-keyshortcuts={index < 9 ? `Control+${index + 1}` : undefined}
              onClick={onNavigate}
            >
              <span className="dock-name">{d.name}</span>
              <span className="dock-role">{d.role}</span>
            </a>
          </li>
        ))}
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
