import type { Destination } from '../lib/routes'

/** Calm stand-in for a persona whose screen is not built yet. No data, no promises beyond the phase. */
export function Placeholder({ destination }: { destination: Destination }) {
  return (
    <section className="screen-body">
      <header className="screen-head">
        <h1>{destination.name}</h1>
        <p className="screen-sub">{destination.role}</p>
      </header>
      <p className="lead">
        {destination.name} arrives in {destination.arrives}.
      </p>
    </section>
  )
}
