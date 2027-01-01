import { useLayoutEffect, useRef } from 'react'
import { mountDeadline } from './deadlinePanel'
import './deadline.css'

export default function DeadlineReview() {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountDeadline(host.current!), [])
  return <section ref={host} aria-label="B 队最后一秒" />
}
