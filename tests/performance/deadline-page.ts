import { mountDeadline } from '../../apps/desktop/renderer/pilot/deadlinePanel'
const dispose = mountDeadline(document.getElementById('review')!)
window.addEventListener('pagehide', dispose, { once: true })
window.addEventListener('pageshow', e => {
  if (e.persisted) window.location.reload()
})
