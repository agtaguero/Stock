import { useLayoutEffect, useRef } from 'react'
import { mountTied } from './tiedPanel'
import './tied-sample.css'

export default function TiedReview() {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountTied(host.current!), [])
  return <section ref={host} aria-label="候选顺序核对" />
}
