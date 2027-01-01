/** P0 prices in yuan, volume in shares, rates in percentage points. Shanghai time. */
import type { components } from './generated'
import type {
  AdjustedReply,
  BreadthReply,
  ClosingKind,
  ClosingReply,
  DailyReply,
  DirectoryReply,
  Exchange,
  GroupReply,
  Instrument,
  QuoteReply,
  ReferenceReply,
} from './online'
export * from './online'
import type { LongReply, LongQuery, PairQuery } from './longHistory'
export * from './longHistory'
import type { DayQuery, DayReply } from './dayReference'
export * from './dayReference'
import type { SessionReply, SessionFactorReply } from './sessionTable'
export * from './sessionTable'
import type { MinuteQuery, MinuteReply } from './minuteArchive'
export * from './minuteArchive'
import type { SnapshotReply } from './stockSnapshot'
export * from './stockSnapshot'
type Model = components['schemas']
export type Library = Model['Library']
export type Period = Model['Period']
export type Alert = Model['Alert']
export type Group = Model['Group']
export type Preferences = Model['Preferences']
export type Quote = Model['Quote']
export type Trade = Model['Trade']
export type Financial = Model['Financial']
export type Level = Model['Level']
export type Bar = Model['Bar']
export type MarketEvent = Model['MarketEvent']
export type TrialArchive = Model['TrialArchive']
export type Intake = Model['Intake']
export type IntakeNote = Model['IntakeNote']
export type IntakeTask = Model['IntakeTask']
export type IntakeAudit = Model['IntakeAudit']
export type TeamRound = Model['TeamRound']
export type TeamPosition = Model['TeamPosition']
export type TrialSample = Model['TrialSample']
export type Portfolio = Model['Portfolio']
export type TrialRecord = Model['TrialRecord']
export type SearchEvent = Model['SearchEvent']
export type OrderTrace = Model['OrderTrace'] | Model['TargetTrace']
export { default as demoTimes } from './demo-times.json'
export type Detail = Model['Detail']
export type FocusUpdate = Model['FocusUpdate']
export type Focus = { symbols: string[]; period: Period }
export type Delta = Model['Delta']
export type Snapshot = Model['Snapshot']
export type Page = Model['Page']
export type Frame = Model['Frame']
export type TestNotice = Model['TestNotice']
export type AlertActivity = Model['AlertActivity']
export type Health = Model['Health']
export type Calculation = Model['Calculation']
export type Batch = Model['Batch']
export type BackupReceipt = Model['BackupReceipt']
export type LoadSample = Model['LoadSample']
export type LoadTick = Model['LoadTick']
export type Run = Model['Run']
export type Diagnostic = Model['Diagnostic']
export type SourceCheck = Model['SourceCheck']
export type BatchPeriod = Model['BatchPeriod']

export type PilotCommand = Model['PilotCommand']
export type PilotResources = Model['PilotResources']
export type ImpactLimits = Model['ImpactLimits']
export type PilotEntry = Model['PilotEntry']
export type PilotArchive = Model['PilotArchive']
export type PilotStatus = Model['PilotStatus']
export type PilotResearch = Model['PilotResearch']
export type PilotFollow = Model['PilotFollow']
export type PilotEvent = Model['PilotEvent']
export type PilotDelivery = Model['PilotDelivery']
export type PilotDelay = Model['PilotDelay']
export type PilotPreference = Model['PilotPreference']
export type PilotChannel = PilotDelivery['channel']
export type PilotTeamId = PilotPreference['team']
export type ResearchStatus = Model['ResearchStatus']
export type ResearchCommand = Model['ResearchCommand']
export type ResearchReceipt = Model['ResearchReceipt']
export type ResearchPlan = Model['ResearchPlan']
export type ResearchReport = Model['ResearchReport']
export type ResearchJob = Model['ResearchJob']
export type ResearchPermissions = Required<Model['Permissions']>
export type ResearchOptions = Required<Model['ResearchOptions']> & { permissions: ResearchPermissions }

export interface Cursor {
  symbol: string
  at: string
  replay: boolean
  library: Library
}
export type LinkMode = 'follow' | 'symbol' | 'time'
export type StartWindow = { cursor: Cursor; mode: LinkMode } | null
export type DetachedWindow = { id: number; state: StartWindow }
export type StreamStatus = 'online' | 'offline' | 'recovering' | 'done'
export interface ServerInfo extends Health {
  location: 'local' | 'remote'
  origin: string
  localPath?: string
  saved: boolean
  canRemember: boolean
}
export type StreamMessage = { type: 'status'; status: StreamStatus } | { type: 'data'; frame: Frame }

export interface Client {
  snapshot(at: string): Promise<Snapshot>
  detail(symbol: string, at: string, period?: Period): Promise<Detail>
  preferences(library: Library): Promise<Preferences>
  save(library: Library, prefs: Preferences): Promise<Preferences>
  // Play one second of demo per wall-clock second until unsubscribed. Sequence recovery handled here.
  stream(
    from: Snapshot,
    onDelta: (data: Delta, updates: FocusUpdate[]) => void,
    status: (state: 'online' | 'offline' | 'recovering' | 'done') => void,
    library?: Library,
    focus?: Focus,
  ): () => void
  // main window broadcasts cursor to secondary windows. Child does not publish.
  publish(cursor: Cursor): void
  onCursor(fn: (cursor: Cursor) => void): () => void
  newWindow(cursor: Cursor, mode: LinkMode): void
  // Returns child bootstrap for secondary only, or null in primary
  initialWindow(): Promise<{ cursor: Cursor; mode: LinkMode } | null>
}

export type IncomeReview = Model['IncomeReview']
export type AsOfQuery = Model['AsOfQuery']
export type AsOfReport = Model['AsOfReport']
export type QuoteEvidence = Model['QuoteEvidence']
export type QuoteFreshness = Model['QuoteFreshness']
export type JointClocks = Model['JointClocks']
export type QuotePairReport = Model['QuotePairReport']
export type FileComparison = Model['FileComparison']
export type FileQuery = {
  query: string
  kind: Exclude<FileComparison['groups'][number]['kind'], 'equal' | 'halted'>
  page: number
}
export type ImportPreview = Model['ImportPreview']
export type LocalEdition = Model['LocalEdition']
export type DailyPoint = Model['DailyPoint']
export type DailySeries = Model['DailySeries']
export type LocalProbe = Model['LocalProbe']
export type ProbeCommand = Model['ProbeCommand']
export type LocalSeriesQuery = { version: number; query?: string; symbol?: string; before?: string }

export interface DesktopBridge extends Omit<Client, 'stream'> {
  onlineQuote(symbol: string): Promise<QuoteReply>
  quoteGroup(symbols: string[]): Promise<GroupReply>
  adjustedHistory(symbol: string): Promise<AdjustedReply>
  referenceHistory(symbol: string): Promise<ReferenceReply>
  dayReference(input: DayQuery): Promise<DayReply>
  minuteArchive(input: MinuteQuery): Promise<MinuteReply>
  stockSnapshot(symbol: string): Promise<SnapshotReply>
  historyComparison(target: Instrument): Promise<DailyReply>
  longHistory(target: LongQuery): Promise<LongReply>
  rangeAdjusted(target: PairQuery): Promise<AdjustedReply>
  marketBreadth(): Promise<BreadthReply>
  marketTable(date: string): Promise<SessionReply>
  marketFactors(date: string): Promise<SessionFactorReply>
  marketClose(kind: ClosingKind): Promise<ClosingReply>
  stockDirectory(market: Exchange): Promise<DirectoryReply>
  cancelQuote(): Promise<void>
  onScaleMismatch(listener: (mismatch: boolean) => void): () => void
  adaptWindow(cursor: Cursor, mode: LinkMode): Promise<void>
  confirmDisplay(): void
  onWindowRead(getState: () => StartWindow): () => void
  detachedWindows(): Promise<DetachedWindow[]>
  recallWindow(id: number): Promise<void>
  stream(
    from: Pick<Snapshot, 'at' | 'dataset' | 'sequence'> & { focus?: Focus },
    library: Library,
    receive: (message: StreamMessage) => void,
  ): () => void
  onServer(listener: (online: boolean, changed: boolean) => void): () => void
  onPreferences(listener: (library: Library, prefs: Preferences) => void): () => void
  status(): Promise<ServerInfo>
  trial(symbol: string, at: string): Promise<TrialArchive>
  intake(at: string): Promise<Intake>
  dailyAsOf(query: AsOfQuery): Promise<AsOfReport>
  dailyQuoteEvidence(bytes: Uint8Array): Promise<QuoteEvidence>
  dailyQuoteFreshness(bytes: Uint8Array): Promise<QuoteFreshness>
  dailyQuoteFreshnessSample(): Promise<QuoteFreshness>
  dailyJointClocks(a: Uint8Array, b: Uint8Array): Promise<JointClocks>
  dailyJointClocksSample(): Promise<JointClocks>
  dailyQuotePairSample(): Promise<QuotePairReport>
  dailyQuotePairs(a: Uint8Array, b: Uint8Array, cutoff?: string): Promise<QuotePairReport>
  dailyBeginReview(a: Uint8Array, b: Uint8Array, filter?: FileQuery): Promise<Model['FileReview']>
  dailyReviewPage(ticket: string, filter: FileQuery): Promise<FileComparison | null>
  dailyEndReview(ticket: string): Promise<void>
  dailyCompareFiles(a: Uint8Array, b: Uint8Array, filter?: FileQuery): Promise<FileComparison>
  // Encoded IncomeReview. Avoid cloning thousands of rows across isolated contexts.
  incomeReview(data: Uint8Array): Promise<string>
  dailyPreview(data: Uint8Array): Promise<ImportPreview>
  dailyCommit(command: Model['ImportCommit']): Promise<LocalEdition>
  dailyDiscard(ticket: string): Promise<void>
  dailyEditions(before?: number): Promise<LocalEdition[]>
  dailySeries(query: LocalSeriesQuery): Promise<DailySeries>
  localProbe(command: ProbeCommand): Promise<LocalProbe>
  pilot(): Promise<PilotStatus>
  pilotResources(): Promise<PilotResources>
  impactLimits(): Promise<ImpactLimits>
  pilotArchive(before?: number): Promise<PilotArchive>
  pilotAt(revision: number): Promise<PilotStatus>
  pilotCommand(input: PilotCommand): Promise<PilotStatus>
  research(query?: { operation?: string; plan?: number }): Promise<ResearchStatus>
  researchCommand(input: ResearchCommand): Promise<ResearchStatus | { refusal: string }>
  diagnostics(): Promise<Diagnostic[]>
  sourceCheck(step: number): Promise<SourceCheck>
  notices(library: Library, at: string): Promise<TestNotice[]>
  alertActivity(library: Library, at: string): Promise<AlertActivity>
  connect(config: { url: string; token: string; remember: boolean } | null): Promise<void>
  backup(): Promise<BackupReceipt>
  loadSample(): Promise<LoadSample>
  loadTick(sequence: number): Promise<LoadTick>
  runs(): Promise<Run[]>
  prepare(period: BatchPeriod, batchId?: string): Promise<Batch>
  verify(task: Calculation): Promise<Record<string, unknown>>
}
