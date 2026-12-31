import { useEffect, useRef } from 'react'
import { mountQuarter } from './quarterPanel'
import './quarter.css'

export default function Quarter({ readOnly }: { readOnly: boolean }) {
  const root = useRef<HTMLElement>(null)
  useEffect(() => mountQuarter(root.current!, readOnly), [readOnly])
  return <section aria-label="季度复盘" ref={root} />
}
