import { mountBackground } from '../../apps/desktop/renderer/pilot/backgroundPanel'
mountBackground(document.getElementById('review')!, (name, data) => {
  const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([raw], { type: 'message/rfc822' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
})
