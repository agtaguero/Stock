import type {
  PilotCommand,
  PilotDelivery,
  PilotFollow,
  PilotPreference,
  PilotResearch,
  PilotStatus,
} from '@stock/contracts'

// Use the selected service action exactly as offered. The bridge accepts no
// recipients, prices, prompts, market snapshots or client-generated outcomes.
export type PilotIntent =
  | ({ action: 'run' } & Pick<PilotResearch['cloud'], 'provider' | 'scenario'>)
  | ({ action: PilotPreference['actions'][number] } & Pick<PilotPreference, 'channel' | 'team'>)
  | ({ action: PilotDelivery['actions'][number] } & Pick<PilotDelivery, 'channel'>)
  | { action: PilotFollow['actions'][number] }

type Copy = Pick<PilotStatus, 'database' | 'scope'>
type Position = Pick<PilotStatus, 'database' | 'scope' | 'revision'>

export function checkCopy(previous: Copy, incoming: Copy) {
  if (incoming.database !== previous.database || incoming.scope !== previous.scope)
    throw new Error('本机资料库已切换或恢复，请关闭投研演练后重新打开。')
}

export function commandFor({ database, scope, revision }: Position, intent: PilotIntent): PilotCommand {
  return { operation: crypto.randomUUID(), database, scope, revision, ...intent }
}

export function checkReply(previous: Position | null, incoming: Position, minimum = 0) {
  if (!previous) return
  checkCopy(previous, incoming)
  if (incoming.revision < Math.max(previous.revision, minimum))
    throw new Error('收到较早的记录，请重新读取本机状态。')
}

type HistoricalStatus = Position & {
  follow: Pick<PilotFollow, 'actions' | 'subscriptions' | 'timeline'>
}

export function checkHistorical(previous: Copy, revision: number, incoming: HistoricalStatus) {
  checkCopy(previous, incoming)
  if (incoming.revision !== revision) throw new Error('资料库或记录已变更，请重新打开演练。')
  const { actions, subscriptions, timeline } = incoming.follow
  if (
    actions.length ||
    subscriptions.some(sub => sub.actions.length) ||
    timeline.some(evt => evt.deliveries.some(delivery => delivery.actions.length))
  )
    throw new Error('历史记录未锁定，无法安全打开。')
}
