import type { ElectronApplication } from '@playwright/test'

export function restartChild(session: { app: ElectronApplication; home: string }): number
export function resources(app: ElectronApplication): {
  processes: number
  pssKiB: number
  threads: number
  descriptors: number
}
