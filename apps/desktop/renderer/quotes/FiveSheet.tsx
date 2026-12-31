import { useEffect, useRef } from 'react'
import type { OnlineQuote } from '@stock/contracts'
import { Sheet } from '@stock/ui'
import { mountFive } from './fivePanel'
import './five.css'

function Viewer({ quote }: { quote?: OnlineQuote }) {
  const root = useRef<HTMLElement>(null)
  useEffect(() => mountFive(root.current!, quote), [quote])
  return <section ref={root} aria-label="本机五分钟原价" />
}
export default function FiveSheet({ quote, close }: { quote?: OnlineQuote; close: () => void }) {
  return (
    <Sheet title="本机五分钟线" className="five-sheet" onClose={close}>
      <Viewer quote={quote} />
    </Sheet>
  )
}
