import { useState, type MouseEvent, type SyntheticEvent } from 'react'

// Native details can coalesce close + reopen into one toggle. Key each visit
// separately so React batching cannot revive an old file or selected date.
export function useFreshDetails() {
  const [visit, setVisit] = useState({ open: false, generation: 0 })
  function onClick(event: MouseEvent<HTMLElement>) {
    event.preventDefault()
    setVisit(prev => ({ open: !prev.open, generation: prev.generation + 1 }))
  }
  function onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (event.target !== event.currentTarget) return
    // Keep expansion by accessibility and find-in-page actions in sync.
    const open = event.currentTarget.open
    setVisit(prev => (prev.open === open ? prev : { open, generation: prev.generation + 1 }))
  }
  return { ...visit, onClick, onToggle }
}
