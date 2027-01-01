import { useLayoutEffect, useRef } from 'react'
import { mountMeter } from './cloudMeterPanel'
import './cloud-trial.css'

export default function MeterReview() {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountMeter(host.current!), [])
  return <section ref={host} aria-label="单次用量与缓存" />
}
