import { Field } from '../ui'
import { formatTime, parseClock } from './dates'
import { useId, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

interface WrapProps {
  label: string
  hint?: string | undefined
  error?: string | null | undefined
  id: string
  children: ReactNode
}

function Wrap({ label, hint, error, id, children }: WrapProps) {
  return (
    <div className="field" data-invalid={error ? true : undefined}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** "24:00" for a day's last minute: the plain "00:00" would read as its start. */
export const clockText = (minutes: number): string => (minutes === 1440 ? '24:00' : formatTime(minutes))

/** A 24-hour time typed as "9", "930" or "9:30"; up and down step a quarter hour. */
export function TimeField({ label, value, onChange, hint }: { label: string; value: string; onChange: (value: string) => void; hint?: string }) {
  const minutes = parseClock(value)
  return (
    <Field
      label={label}
      value={value}
      inputMode="numeric"
      autoComplete="off"
      {...(hint ? { hint } : {})}
      onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        if (!Number.isNaN(minutes)) onChange(clockText(minutes))
      }}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowUp' ? 15 : e.key === 'ArrowDown' ? -15 : 0
        if (step === 0 || Number.isNaN(minutes)) return
        e.preventDefault()
        onChange(clockText(Math.min(1440, Math.max(0, minutes + step))))
      }}
    />
  )
}

export interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'onChange' | 'value'> {
  label: string
  hint?: string
  error?: string | null
  value: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}

/** A `select` that looks like the `Field` input. */
export function SelectField({ label, hint, error, options, value, onChange, ...rest }: SelectFieldProps) {
  const id = useId()
  return (
    <Wrap label={label} hint={hint} error={error} id={id}>
      <select
        {...rest}
        id={id}
        className="field-input"
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Wrap>
  )
}

export interface TextAreaFieldProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'onChange' | 'value'> {
  label: string
  hint?: string
  error?: string | null
  value: string
  onChange: (value: string) => void
}

export function TextAreaField({ label, hint, error, value, onChange, ...rest }: TextAreaFieldProps) {
  const id = useId()
  return (
    <Wrap label={label} hint={hint} error={error} id={id}>
      <textarea
        {...rest}
        id={id}
        className="field-input field-textarea"
        value={value}
        rows={rest.rows ?? 4}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </Wrap>
  )
}

export interface CheckFieldProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** A labelled checkbox with a 44px hit target. */
export function CheckField({ label, checked, onChange }: CheckFieldProps) {
  const id = useId()
  return (
    <div className="check">
      <input id={id} type="checkbox" className="check-input" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} className="check-label">
        {label}
      </label>
    </div>
  )
}
