export interface SegmentedOption<V extends string> {
  value: V
  label: string
}

export interface SegmentedProps<V extends string> {
  label: string
  options: readonly SegmentedOption<V>[]
  value: V
  onChange: (value: V) => void
}

/** Radio group drawn as joined segments; arrow keys move the selection. */
export function Segmented<V extends string>({ label, options, value, onChange }: SegmentedProps<V>) {
  function move(index: number, step: number): void {
    const next = options[(index + step + options.length) % options.length]
    if (next) onChange(next.value)
  }
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className="segmented-option"
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault()
                move(index, 1)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault()
                move(index, -1)
              }
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
