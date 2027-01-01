import { useEffect, useRef } from 'react'
import { mountBackground } from './backgroundPanel'
import './background.css'

export default function BackgroundReview() {
  const container = useRef<HTMLElement>(null)
  useEffect(() => mountBackground(container.current!), [])
  return <section ref={container} aria-label="关窗与重连预览" />
}
