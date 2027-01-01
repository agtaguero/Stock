import { useRef, useEffect } from 'react'
import { mountShared } from './sharedPanel'
import './shared-book.css'

export default function SharedReview() {
  const root = useRef<HTMLElement>(null)
  useEffect(() => mountShared(root.current!), [])
  return <section ref={root} aria-label="多股冻结" />
}
