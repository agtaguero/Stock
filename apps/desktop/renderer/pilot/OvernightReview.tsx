import { useRef, useEffect } from 'react'
import { mountOvernight } from './overnightPanel'
import './overnight.css'

export default function OvernightReview() {
  const root = useRef<HTMLElement>(null)
  useEffect(() => mountOvernight(root.current!), [])
  return <section ref={root} aria-label="跨日提醒" />
}
