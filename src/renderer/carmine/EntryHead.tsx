import { useId, type ReactNode } from 'react'
import type { Goal } from '../../shared/types'
import { navigate } from '../app/useRoute'
import { formatClock } from '../lib/clock'
import { Field, Segmented } from '../ui'
import type { TrainingBlock } from './useTrainingBlocks'

export interface EntryValues {
  title: string
  start: string
  /** Picker value: the training block's concrete id, or ''. */
  blockKey: string
  goal: string
}

interface EntryHeadProps {
  sport: 'lifting' | 'running'
  values: EntryValues
  onChange: (next: EntryValues) => void
  blocks: TrainingBlock[]
  goals: Goal[]
  titleHint?: string
}

const SPORTS = [
  { value: 'lifting', label: 'Lifting' },
  { value: 'running', label: 'Running' },
] as const

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <select id={id} className="field-input" value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </div>
  )
}

/** Title, start, optional block link and goal: shared by both entry forms. */
export function EntryHead({ sport, values, onChange, blocks, goals, titleHint }: EntryHeadProps) {
  const set = (patch: Partial<EntryValues>): void => onChange({ ...values, ...patch })
  return (
    <div className="entry-head">
      <Segmented
        label="Sport"
        options={SPORTS}
        value={sport}
        onChange={(next) => navigate(next === 'lifting' ? 'carmine/new/lifting' : 'carmine/new/running')}
      />
      <div className="entry-fields">
        <Field label="Title" value={values.title} onChange={(e) => set({ title: e.target.value })} hint={titleHint} autoComplete="off" />
        <Field label="Start" type="datetime-local" value={values.start} onChange={(e) => set({ start: e.target.value })} />
        <Select
          label="Training block"
          value={values.blockKey}
          onChange={(blockKey) => {
            const picked = blocks.find((b) => b.block.id === blockKey)?.block
            set({ blockKey, ...(picked?.goal ? { goal: picked.goal } : {}) })
          }}
        >
          <option value="">None</option>
          {blocks.map(({ block }) => (
            <option key={block.id} value={block.id}>
              {formatClock(Date.parse(block.start))} {block.title}
            </option>
          ))}
        </Select>
        <Select label="Goal" value={values.goal} onChange={(goal) => set({ goal })}>
          <option value="">None</option>
          {goals.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </Select>
      </div>
    </div>
  )
}
