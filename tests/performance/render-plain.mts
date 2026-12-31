// Unminified control for the renderer experiment. Only the JS minifier changes.
import current from '../../electron.vite.config'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  ...current,
  renderer: {
    ...current.renderer,
    build: {
      ...current.renderer?.build,
      minify: false,
      cssMinify: false,
    },
  },
})
