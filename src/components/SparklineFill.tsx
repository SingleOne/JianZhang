import { useId } from 'react'

export function SparklineFill({ d }: { d: string }) {
  const fillId = useId()
  return (
    <>
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.25" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={d} style={{ fill: `url(#${fillId})`, stroke: 'none' }} />
    </>
  )
}
