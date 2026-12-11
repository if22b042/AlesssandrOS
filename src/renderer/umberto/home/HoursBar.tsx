import { hoursLabel } from './homeModel'
import './home.css'

export function HoursBar({ done, deserved }: { done: number; deserved: number }) {
  return (
    <div className="hm-bar">
      <progress max={Math.max(deserved, 1)} value={Math.min(done, deserved)} aria-label={`Study hours, ${hoursLabel(done, deserved)}`} />
      <span>{hoursLabel(done, deserved)}</span>
    </div>
  )
}
