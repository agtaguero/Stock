import { useLayoutEffect, useRef } from 'react'
import { mountTrial } from './cloudTrialPanel'
import './cloud-trial.css'

export default function TrialReview() {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountTrial(host.current!), [])
  return <section ref={host} aria-label="云端试运行记录" />
}
