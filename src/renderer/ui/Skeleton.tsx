export interface SkeletonProps {
  /** Any CSS length; defaults to the full width of the container. */
  width?: string
  height?: string
  className?: string
}

/** Loading placeholder in the shape of what is coming. Decorative: hidden from assistive tech. */
export function Skeleton({ width = '100%', height = '1em', className }: SkeletonProps) {
  return <span className={`skeleton${className ? ` ${className}` : ''}`} style={{ width, height }} aria-hidden="true" />
}
