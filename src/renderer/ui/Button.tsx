import type { ButtonHTMLAttributes } from 'react'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'quiet'
  /** Work in flight: keeps the label, blocks clicks, shows a pulse bar. */
  busy?: boolean
}

export function Button({ variant = 'secondary', busy = false, disabled, className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={`btn btn-${variant}${className ? ` ${className}` : ''}`}
      disabled={disabled}
      aria-disabled={disabled || busy || undefined}
      aria-busy={busy || undefined}
      data-busy={busy || undefined}
      onClick={busy ? undefined : rest.onClick}
    />
  )
}
