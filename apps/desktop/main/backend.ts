import { app, safeStorage } from 'electron'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Health, ServerInfo } from '@stock/contracts'
import { handshake, messages, protocol, secureOrigin, ServiceError, type Connect } from './protocol'

export type Target = {
  origin: string
  token: string
  location: 'remote' | 'local'
  expected?: string
  database?: string
}
type Live = Target & { health: Health }
const timeout = 6500
// A window lease belongs to one Electron process, never to a renderer or a stored token.
const windowId = randomUUID()

function available() {
  if (!safeStorage.isEncryptionAvailable()) return false
  return (
    process.platform !== 'linux' ||
    !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())
  )
}

async function request<T>(
  target: Target,
  path: string,
  body?: unknown,
  operation?: string,
  read: (response: Response) => Promise<T> = response => response.json() as Promise<T>,
): Promise<{ item: T; instance: string }> {
  const heavy =
    path.startsWith('local/') ||
    path.startsWith('history/') ||
    path === 'verify' ||
    path === 'load' ||
    path === 'backup'
  const headers: Record<string, string> = { Authorization: 'Bearer ' + target.token }
  if (path.startsWith('research/')) headers['X-Stock-Window'] = windowId
  if (target.database) headers['X-Stock-Database'] = target.database
  const binary = body instanceof Uint8Array
  if (body !== undefined)
    headers['Content-Type'] = binary ? 'application/octet-stream' : 'application/json'
  if (operation) headers['Idempotency-Key'] = operation
  const response = await fetch(target.origin + '/v1/' + path, {
    method: operation ? 'PUT' : body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : binary ? Buffer.from(body) : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(heavy ? 55000 : timeout),
  })
  if (!response.ok) {
    const data = (await response.json()) as { detail?: unknown }
    if (response.status === 401) throw new ServiceError('连接未获授权，请检查服务密钥')
    if (
      path === 'research/commands' &&
      [409, 422].includes(response.status) &&
      response.headers.get('X-Stock-Instance') &&
      typeof data.detail === 'string'
    ) {
      // Only an explicit refusal from the checked instance can retire an intent.
      return {
        item: { refusal: data.detail.slice(0, 120) } as T,
        instance: response.headers.get('X-Stock-Instance')!,
      }
    }
    throw new ServiceError(
      typeof data.detail === 'string' ? data.detail.slice(0, 120) : '后台拒绝了当前请求',
    )
  }
  return { item: await read(response), instance: response.headers.get('X-Stock-Instance') ?? '' }
}

async function check(target: Target, identity?: string): Promise<Live> {
  const { item, instance } = await request<Health>(target, 'health')
  handshake(item, target.expected)
  if (instance !== item.instance || (identity && item.database !== identity))
    throw new ServiceError('服务身份或资料库已改变，需手动确认连接')
  return { ...target, health: item, database: item.database }
}

async function stop(child?: ChildProcessWithoutNullStreams) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  child.stdin.end()
  const timer = setTimeout(() => {
    if (child.exitCode === null && !child.signalCode) child.kill()
  }, 8500)
  timer.unref()
  await new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer)
      resolve()
    }
    child.once('close', finish)
    child.once('error', finish)
    setTimeout(finish, 9500).unref()
  })
}

export class Authority {
  private readonly profile = join(app.getPath('userData'), 'server.bin')
  private saved = false
  private profileError = false
  private remote?: Target
  private live?: Live
  private identity?: string
  private opening?: Promise<Live>
  private child?: ChildProcessWithoutNullStreams
  private prepared?: { child: ChildProcessWithoutNullStreams; token: string }
  private cancelling?: Promise<void>
  private phase: 'waiting' | 'active' | 'closed' = 'waiting'
  private generation = 0
  private switching = false

  constructor(
    private readonly root: string,
    private readonly onLocalExit: () => void,
  ) {
    // Only the owner of the single-instance lock reaches this point. Do not
    // touch safeStorage or create a data directory before Electron is ready.
    if (process.platform !== 'linux') return
    try {
      if (!lstatSync(this.profile, { throwIfNoEntry: false })) this.prepared = this.launch(true)
    } catch {
      // A failed preflight is optional. Re-read the profile at activation.
    }
  }

  activate() {
    if (this.phase !== 'waiting' || !app.isReady()) throw new ServiceError('桌面尚未就绪或已退出')
    this.phase = 'active'
    try {
      const profile = lstatSync(this.profile, { throwIfNoEntry: false })
      if (!profile) return
      if (!profile.isFile()) throw new Error()
      const bytes = readFileSync(this.profile)
      if (!available()) throw new Error()
      const config = JSON.parse(safeStorage.decryptString(bytes))
      const parsed = messages.connect.parse(config.remote)
      if (!parsed || !parsed.remember || !config.database) throw new Error()
      this.remote = { origin: secureOrigin(parsed.url), token: parsed.token, location: 'remote' }
      this.identity = config.database
      this.saved = true
    } catch {
      this.profileError = true
    }
    if (this.prepared) {
      this.cancelling = stop(this.prepared.child)
      this.prepared = undefined
    }
  }

  private launch(prepare: boolean) {
    const token = randomBytes(36).toString('base64url')
    const packed = app.isPackaged
    const base = packed ? join(process.resourcesPath, 'backend') : app.getAppPath()
    const executable = packed
      ? join(base, process.platform === 'win32' ? 'stock-server.exe' : 'stock-server')
      : join(base, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
    const args = packed ? [] : ['-m', 'apps.server']
    args.push('--desktop', '--data-dir', this.root)
    if (prepare) args.push('--prepare-desktop')
    const env: NodeJS.ProcessEnv = {
      GUANCHAO_TOKEN: token,
      PYTHONUTF8: '1',
      PYTHONNOUSERSITE: '1',
      PYTHONIOENCODING: 'utf-8',
    }
    for (const name of [
      'PATH',
      'LANG',
      'HOME',
      'TMPDIR',
      'TZ',
      'SYSTEMROOT',
      'USERPROFILE',
      'TEMP',
      'APPDATA',
    ]) {
      if (process.env[name]) env[name] = process.env[name]
    }
    const child = spawn(executable, args, {
      env,
      cwd: base,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    child.stderr.on('data', data => {
      if (!packed && process.env.GUANCHAO_DEBUG === '1')
        process.stderr.write(String(data).replaceAll(token, '[redacted]'))
    })
    child.stdin.on('error', () => {})
    child.once('error', () => {
      if (this.prepared?.child === child) this.prepared = undefined
    })
    child.once('exit', () => {
      if (this.prepared?.child === child) this.prepared = undefined
      if (this.child === child) {
        this.child = undefined
        if (this.live?.location === 'local') {
          this.live = undefined
          if (!this.switching) this.onLocalExit()
        }
      }
    })
    return { child, token }
  }

  private async local(): Promise<Target> {
    if (this.phase !== 'active') throw new ServiceError('桌面尚未就绪或已退出')
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    const early = this.prepared
    this.prepared = undefined
    const { child, token } = early ?? this.launch(false)
    this.child = child
    const lines = createInterface({ input: child.stdout })
    try {
      const first = await new Promise<string>((resolve, reject) => {
        const fail = () =>
          reject(new ServiceError('本机服务启动失败，请确认数据目录可写且未被其他服务占用'))
        const timer = setTimeout(fail, 25000)
        child.once('error', fail)
        lines.once('close', () => {
          clearTimeout(timer)
          fail()
        })
        lines.once('line', line => {
          clearTimeout(timer)
          resolve(line)
        })
        if (early) child.stdin.write(Buffer.from([1]))
      })
      const ready = JSON.parse(first)
      if (
        ready.protocol !== protocol ||
        !Number.isInteger(ready.port) ||
        ready.port < 1 ||
        ready.port > 65535 ||
        !/^[a-f0-9]{32}$/.test(ready.instance)
      )
        throw new ServiceError('桌面与本机后台版本不兼容')
      return {
        origin: 'http://127.0.0.1:' + ready.port,
        token,
        location: 'local',
        expected: ready.instance,
      }
    } catch (e) {
      stop(child)
      throw e
    } finally {
      lines.close()
    }
  }

  private async checked(target: Target, identity?: string): Promise<Live> {
    const owner = this.child
    const result = await check(target, identity)
    // The old process may exit while the last health response is in flight.
    // Never republish its dead endpoint after the exit listener cleared it.
    if (
      target.location === 'local' &&
      (!owner || this.child !== owner || owner.exitCode !== null || owner.signalCode !== null)
    ) {
      throw new ServiceError('本机后台已退出，正在重新连接')
    }
    return result
  }

  async ensure(refresh = false): Promise<Live> {
    if (this.phase !== 'active') throw new ServiceError('桌面尚未就绪或已退出')
    if (this.profileError) throw new ServiceError('无法解锁服务器配置，请重新选择后台')
    if (this.switching) throw new ServiceError('正在切换后台，请稍后再试')
    if (this.opening) return this.opening
    if (this.live && !refresh) return this.live
    const epoch = this.generation
    const open = async () => {
      const target = this.remote ?? this.live ?? (await this.local())
      const connection = await this.checked(target, this.identity)
      if (this.generation !== epoch) throw new ServiceError('连接已切换')
      this.live = connection
      this.identity = connection.health.database
      return connection
    }
    this.opening = open()
    try {
      return await this.opening
    } catch (e) {
      if (!this.remote && !this.live) await stop(this.child)
      throw e
    } finally {
      this.opening = undefined
    }
  }

  async status(): Promise<ServerInfo> {
    const active = await this.ensure(true)
    return {
      ...active.health,
      location: active.location,
      origin: active.origin,
      localPath: active.location === 'local' ? this.root : undefined,
      saved: this.saved,
      canRemember: available(),
    }
  }

  // Keep the origin fixed for the whole call. Never route a file or a probe
  // through the normal reconnection path, even during a concurrent switch.
  async localOnly(path: string, body?: unknown) {
    const epoch = this.generation
    if (this.remote || this.switching) throw new ServiceError('请先切回本机后台')
    const active = await this.ensure()
    if (active.location !== 'local' || epoch !== this.generation || this.switching)
      throw new ServiceError('当前后台已切换，请重新核对')
    // Keep the validated document serialized across the main and preload boundaries.
    // Failures still use the JSON error path. Verify the local instance before delivery.
    const response =
      path === 'income'
        ? await request<string>(active, 'local/income', body, undefined, res => res.text())
        : await request(active, 'local/' + path, body)
    if (epoch !== this.generation || response.instance !== active.health.instance || this.switching)
      throw new ServiceError('服务已切换，请核对保存结果')
    return response.item
  }

  async send(path: string, body?: unknown, save = false) {
    const epoch = this.generation
    const operation = save ? randomUUID() : undefined
    for (let attempt = 0; attempt < 2; attempt++) {
      const active = await this.ensure(attempt !== 0)
      if (epoch !== this.generation) break
      try {
        const result = await request(active, path, body, operation)
        if (epoch !== this.generation) break
        if (result.instance === active.health.instance) return result.item
      } catch (e) {
        if (e instanceof ServiceError || attempt || (body !== undefined && !save)) throw e
      }
    }
    throw new ServiceError('资料库或服务实例已变更，请重新载入')
  }

  async switch(config: Connect) {
    if (this.phase !== 'active') throw new ServiceError('桌面尚未就绪或已退出')
    if (this.switching) throw new ServiceError('已有连接请求')
    this.switching = true
    await this.opening?.catch(() => {})
    const previousChild = this.child
    try {
      let next: Target | undefined
      if (config) next = { origin: secureOrigin(config.url), token: config.token, location: 'remote' }
      const keepLocal = !next && this.live?.location === 'local'
      const candidate = await this.checked(
        next ?? (keepLocal && this.live ? this.live : await this.local()),
      )
      if (config?.remember) {
        if (!available()) throw new ServiceError('系统密钥环不可用，请使用仅本次连接')
        const file = this.profile + '.new'
        const contents = safeStorage.encryptString(
          JSON.stringify({ remote: config, database: candidate.health.database }),
        )
        writeFileSync(file, contents, { mode: 0o600 })
        renameSync(file, this.profile)
      } else {
        try {
          unlinkSync(this.profile)
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        }
      }
      if (
        this.live &&
        (candidate.database !== this.live.database ||
          candidate.origin !== this.live.origin ||
          candidate.location !== this.live.location)
      ) {
        await this.detach()
      }
      this.generation++
      this.live = candidate
      this.identity = candidate.health.database
      this.remote = next
      this.saved = !!config?.remember
      this.profileError = false
      if (next) {
        const child = this.child
        this.child = undefined
        stop(child)
      }
    } catch (error) {
      // Discard a newly started, unverified local service only. The previous
      // authority and its profile remain active on a rejected switch.
      if (this.child && this.child !== previousChild) {
        const candidate = this.child
        this.child = undefined
        await stop(candidate)
      }
      throw error
    } finally {
      this.switching = false
    }
  }

  async detach() {
    const current = this.live
    if (!current || current.health.research === undefined) return
    // If the connection was lost, the server expires the foreground lease by itself.
    await request(current, 'research/presence/closed', {}).catch(() => undefined)
  }

  async shutdown() {
    this.phase = 'closed'
    await this.detach()
    this.generation++
    await Promise.all([stop(this.child), stop(this.prepared?.child), this.cancelling])
    this.prepared = undefined
  }
}
