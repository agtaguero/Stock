// Experimental renderer only. The Electron main process, preload script, HTML
// settings, CSS and the local backend stay on the normal production settings.
import current from '../../electron.vite.config'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  ...current,
  renderer: {
    ...current.renderer,
    build: {
      ...current.renderer?.build,
      minify: 'oxc',
      cssMinify: false,
    },
  },
})
