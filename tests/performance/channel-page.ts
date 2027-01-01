import { mountChannelPaths } from '../../apps/desktop/renderer/pilot/channelPanel'
const dispose = mountChannelPaths(document.getElementById('review')!)
window.addEventListener('pagehide', dispose, { once: true })
window.addEventListener('pageshow', e => {
  if (e.persisted) window.location.reload()
})
