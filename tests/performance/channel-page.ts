import { mountChannelPaths } from '../../apps/desktop/renderer/pilot/channelPanel'
// Standalone mode only. The desktop keeps its existing no-download policy.
function save(csv: string, blank: boolean) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.download = blank ? 'Stock-views-blank.csv' : 'Stock-views.csv'
  link.href = url
  try {
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
const dispose = mountChannelPaths(document.getElementById('review')!, false, save)
window.addEventListener('pagehide', dispose, { once: true })
window.addEventListener('pageshow', e => {
  if (e.persisted) window.location.reload()
})
