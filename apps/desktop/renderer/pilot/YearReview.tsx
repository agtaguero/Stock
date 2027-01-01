import { useLayoutEffect, useRef } from 'react'
import { mountYear } from './yearPanel'
import './year-review.css'
import './year-sheet.css'

export default function YearReview() {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountYear(host.current!), [])
  return <section ref={host} aria-label="两年日线复核" />
}
