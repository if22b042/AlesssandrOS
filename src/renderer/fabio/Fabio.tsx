import { useNow } from '../lib/useNow'
import type { ProjectView } from '../../main/wiring/types'
import { Dashboard } from './Dashboard'
import { useHash, useRequest } from './hooks'
import { parseFabioRoute } from './model'
import { Projects } from './Projects'
import './fabio.css'

/** `#fabio` (project cards) and `#fabio/<id>` (one project's dashboard). */
export function Fabio() {
  const route = parseFabioRoute(useHash())
  const nowMs = useNow(60_000)
  const { load, reload } = useRequest<ProjectView[]>(() => window.aos.invoke('projects:list'), 'projects')
  return route.kind === 'project' ? <Dashboard id={route.id} load={load} reload={reload} nowMs={nowMs} /> : <Projects load={load} reload={reload} nowMs={nowMs} />
}
