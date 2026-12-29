import { useRef, useState } from 'react'
import { problem } from './values'

export function useJob() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(false)
  async function run(label: string, task: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(label)
    setError('')
    try {
      await task()
    } catch (e) {
      setError(problem(e))
    } finally {
      lock.current = false
      setBusy('')
    }
  }
  return {
    run,
    busy: !!busy,
    status: busy ? (
      <p role="status" className="local-info">
        {busy}
      </p>
    ) : error ? (
      <p role="alert" className="warning local-info">
        {error}
      </p>
    ) : null,
  }
}
