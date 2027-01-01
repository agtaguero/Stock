import { useLayoutEffect, useRef } from 'react'
import { mountBenchmark } from './benchmarkPanel'
import './benchmark.css'

export default function BenchmarkReview() {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountBenchmark(host.current!), [])
  return <section ref={host} aria-label="D 队同题复核" />
}
