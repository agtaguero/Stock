import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const entry = (folder: string) => resolve('apps/desktop', folder, 'index.ts')
const alias = Object.fromEntries(
  ['contracts', 'client', 'ui', 'charts'].map(name => ['@stock/' + name, resolve('packages', name)]),
)

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: entry('main') }, output: { format: 'cjs' } },
    },
  },
  preload: {
    resolve: { alias },
    build: {
      externalizeDeps: false,
      rollupOptions: { input: { index: entry('preload') }, output: { format: 'cjs' } },
    },
  },
  renderer: {
    root: resolve('apps/desktop/renderer'),
    resolve: { alias },
    server: { host: '127.0.0.1' },
    plugins: [react()],
    build: {
      minify: 'oxc',
      cssMinify: false,
      rollupOptions: { input: resolve('apps/desktop/renderer/index.html') },
    },
  },
})
