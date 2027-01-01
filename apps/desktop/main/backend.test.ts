import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Authority } from './backend'

const desktop = vi.hoisted(() => ({
  root: '',
  ready: false,
  unlock: vi.fn((bytes: Buffer) => bytes.toString()),
  start: vi.fn(),
}))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    isReady: () => desktop.ready,
    getAppPath: () => desktop.root,
    getPath: () => desktop.root,
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'test',
    decryptString: desktop.unlock,
  },
}))
vi.mock('node:child_process', () => ({ spawn: desktop.start }))

const identity = { database: 'b'.repeat(32), instance: 'c'.repeat(32) }
const profile = () => join(desktop.root, 'server.bin')
const local = () => join(desktop.root, 'local')
function saveProfile() {
  const remote = { url: 'https://fixture.invalid', token: 'q'.repeat(42), remember: true }
  writeFileSync(profile(), JSON.stringify({ database: identity.database, remote }))
}

function childProcess() {
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stderr: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: null as number | null,
    signalCode: null,
    writes: [] as number[],
    quit() {
      if (proc.exitCode !== null) return
      proc.exitCode = 0
      proc.stdout.end()
      proc.emit('exit', 0)
      proc.emit('close', 0)
    },
    hello() {
      proc.stdout.write(JSON.stringify({ protocol: 1, port: 4001, instance: identity.instance }) + '\n')
    },
  })
  proc.stdin.on('data', bytes => {
    proc.writes.push(...bytes)
    proc.hello()
  })
  proc.stdin.once('finish', () => proc.quit())
  return proc
}
const health = vi.fn(async () =>
  Response.json(
    {
      ...identity,
      protocol: 1,
      source: 'fixture',
      dataset: 'demo-20261229-v3',
      trading: false,
      ai: false,
    },
    { headers: { 'X-Stock-Instance': identity.instance } },
  ),
)
const children: ReturnType<typeof childProcess>[] = []
function create() {
  return new Authority(local(), vi.fn())
}
function activate(service: Authority) {
  desktop.ready = true
  service.activate()
}

describe.runIf(process.platform === 'linux')('desktop activation', () => {
  beforeEach(() => {
    desktop.ready = false
    desktop.root = mkdtempSync(join(tmpdir(), 'stock-activation-'))
    desktop.start.mockImplementation((_exe: string, args: string[]) => {
      const child = childProcess()
      children.push(child)
      if (!args.includes('--prepare-desktop')) queueMicrotask(() => child.hello())
      return child
    })
    vi.stubGlobal('fetch', health)
  })
  afterEach(() => {
    children.splice(0).forEach(child => child.quit())
    rmSync(desktop.root, { recursive: true, force: true })
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })
  it('sends just one signal for concurrent opens, never for a subsequent restart', async () => {
    const service = create()
    expect(children).toHaveLength(1)
    expect(() => service.activate()).toThrow('未就绪')
    await expect(service.ensure()).rejects.toThrow('未就绪')
    await expect(service.switch(null)).rejects.toThrow('未就绪')
    expect(children[0].writes).toEqual([])
    expect(existsSync(local())).toBe(false)
    activate(service)
    expect(() => service.activate()).toThrow()
    expect(existsSync(local())).toBe(false)
    const results = await Promise.all([service.ensure(), service.ensure(true), service.status()])
    expect(results.map(r => r.location)).toEqual(['local', 'local', 'local'])
    expect(health).toHaveBeenCalledTimes(1)
    expect(children[0].writes).toEqual([1])
    children[0].quit()
    expect((await service.status()).location).toBe('local')
    expect(children).toHaveLength(2)
    expect(children[1].writes).toEqual([])
    await service.shutdown()
    await expect(service.ensure()).rejects.toThrow('已退出')
  })
  it.each(['before', 'during'])('a remote profile saved %s preparation must win', async time => {
    if (time === 'before') saveProfile()
    const s = create()
    expect(desktop.unlock).not.toHaveBeenCalled()
    expect(children.length).toBe(time === 'before' ? 0 : 1)
    if (time === 'during') saveProfile()
    activate(s)
    expect((await s.status()).location).toBe('remote')
    expect(desktop.unlock).toHaveBeenCalledTimes(1)
    expect(health).toHaveBeenCalledWith('https://fixture.invalid/v1/health', expect.anything())
    await s.shutdown()
    expect(existsSync(local())).toBe(false)
    if (time === 'during') {
      expect(children[0].writes).toEqual([])
      expect(children[0].exitCode).toBe(0)
    }
  })
  it.each(['existing', 'late', 'dangling', 'locked'])(
    'does not select a local store for a %s invalid profile',
    async kind => {
      if (kind === 'existing') writeFileSync(profile(), 'invalid')
      if (kind === 'dangling') symlinkSync(local(), profile())
      if (kind === 'locked') {
        saveProfile()
        desktop.unlock.mockImplementationOnce(() => {
          throw Error('unavailable')
        })
      }
      const s = create()
      if (kind === 'late') writeFileSync(profile(), 'invalid')
      activate(s)
      await expect(s.status()).rejects.toThrow('解锁')
      await s.shutdown()
      expect(health).not.toHaveBeenCalled()
      expect(children).toHaveLength(kind === 'late' ? 1 : 0)
      if (kind === 'late') expect(children[0].writes).toEqual([])
      expect(existsSync(local())).toBe(false)
    },
  )
  it.each(['not-ready', 'activated'])('quits while %s without sending a byte', async phase => {
    const s = create()
    if (phase === 'activated') activate(s)
    await s.shutdown()
    expect(children[0].writes).toEqual([])
    expect(children[0].exitCode).toBe(0)
    expect(existsSync(local())).toBe(false)
    desktop.ready = true
    expect(() => s.activate()).toThrow()
  })
  it.each(['exit', 'error', 'throw'])('can start normally after an early %s', async mode => {
    if (mode === 'throw')
      desktop.start.mockImplementationOnce(() => {
        throw Error('unavailable')
      })
    const s = create()
    if (mode === 'error') children[0].emit('error', new Error('spawn failed'))
    if (mode !== 'throw') children[0].quit()
    expect(health).not.toHaveBeenCalled()
    activate(s)
    expect((await s.status()).location).toBe('local')
    expect(desktop.start).toHaveBeenCalledTimes(2)
    expect(children.flatMap(c => c.writes)).toEqual([])
    await s.shutdown()
  })
})
