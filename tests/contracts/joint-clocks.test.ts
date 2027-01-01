import { afterEach, describe, expect, it, vi } from 'vitest'
import { messages } from '../../apps/desktop/main/protocol'
import { inspectJoint, jointCounts, validJoint } from '../../apps/desktop/renderer/quotes/jointClocks'
import demo from '../../docs/evidence/p2/joint-clocks.json'

afterEach(() => vi.unstubAllGlobals())
const custom = {
  ...demo,
  left: { ...demo.left, mode: 'local' },
  right: { ...demo.right, mode: 'local' },
}
const file = () => new File(['abcd'], 'PRIVATE.csv')

describe('按两个成交时钟复查', () => {
  it('三档边际和共同检查点相符，区分没有价格可比和价格相同', () => {
    expect(validJoint(custom, 'local')).toBe(true)
    expect(validJoint(demo, 'synthetic')).toBe(true)
    expect(demo.profiles.map(({ total }) => jointCounts(total))).toEqual([
      { both: 13916, aligned: 4629 },
      { both: 2781, aligned: 926 },
      { both: 462, aligned: 0 },
    ])
    expect(validJoint(demo, 'local')).toBe(false)
    expect(validJoint(custom, 'synthetic')).toBe(false)
    for (const x of [
      undefined,
      null,
      {},
      [],
      42,
      { ...demo, profiles: Array(3) },
      { ...demo, left: custom.left },
      { ...demo, right: null },
      { ...demo, sourceId: 'not allowed' },
    ]) {
      expect(validJoint(x, 'synthetic')).toBe(false)
    }
  })
  it('拒绝额外字段、格式错误、缺格、权限声明和两路分开时与合并时的矛盾', () => {
    const one = demo.profiles[0]
    for (const patch of [
      { spans: Array(16) },
      { step: 5 },
      { total: null },
      { spans: [...one.spans, one.spans[0]] },
      { values: [] },
    ]) {
      expect(
        validJoint(
          { ...demo, profiles: [{ ...one, ...patch }, ...demo.profiles.slice(1)] },
          'synthetic',
        ),
      ).toBe(false)
    }
    for (const patch of [
      { equal: 1 },
      { price_difference: -1 },
      { neither: 0.2 },
      { left_only: 62, right_only: 182 },
      { longest: 0 },
      { longest: 60 },
      { source_id: '' },
      { longest: 57 },
      { different_reference: 1, equal: 4627 },
    ]) {
      const r = structuredClone(demo)
      Object.assign(r.profiles[0].total, patch)
      expect(validJoint(r, 'synthetic')).toBe(false)
    }
    for (const side of ['left', 'right'] as const) {
      for (const patch of [{ observation_days: 1 }, { permission_granted: true }, { mode: 'local' }]) {
        const r = structuredClone(demo)
        Object.assign(r[side], patch)
        expect(validJoint(r, 'synthetic')).toBe(false)
      }
    }
    const r = structuredClone(demo)
    r.profiles[0].spans[8].price_difference = 0
    r.profiles[0].spans[8].equal++
    expect(validJoint(r, 'synthetic')).toBe(false)
  })
  it('主进程只收两个受限字节数组，不打开路径', () => {
    const v = new Uint8Array([3])
    expect(messages.dailyJointClocks.safeParse([v, v]).success).toBe(true)
    for (const input of [
      v,
      [],
      [v],
      [v, v, v],
      [new Uint8Array(4194305), v],
      [v, new Uint8Array()],
      [v, file()],
      ['name.csv', v],
      [v, {}],
    ]) {
      expect(messages.dailyJointClocks.safeParse(input).success).toBe(false)
    }
  })
  it('文件出错不查样例，对两个大小和不可读文件分别检查', async () => {
    const audit = vi.fn().mockResolvedValue(custom),
      sample = vi.fn().mockResolvedValue(demo)
    vi.stubGlobal('window', { guanchao: { dailyJointClocks: audit, dailyJointClocksSample: sample } })
    const active = { current: true }
    await expect(inspectJoint([file(), new File(['x'], 'OTHER.txt')], active)).rejects.toThrow('.csv')
    const bad = file()
    vi.spyOn(bad, 'arrayBuffer').mockRejectedValue(new Error('PRIVATE'))
    await expect(inspectJoint([bad, file()], active)).rejects.toThrow('无法读取')
    expect(audit).not.toHaveBeenCalled()
    expect(sample).not.toHaveBeenCalled()
    await expect(inspectJoint(null, active)).resolves.toEqual(demo)
    await expect(inspectJoint([file(), file()], active)).resolves.toEqual(custom)
    expect(audit).toHaveBeenCalledWith(
      new Uint8Array([97, 98, 99, 100]),
      new Uint8Array([97, 98, 99, 100]),
    )
    audit.mockResolvedValueOnce(demo)
    await expect(inspectJoint([file(), file()], active)).rejects.toThrow('统计不完整')
  })
  it('选择、读取、核验和返回时重新核对当前页面', async () => {
    const side = file()
    const read = vi.spyOn(side, 'arrayBuffer')
    const active = { current: false }
    const audit = vi.fn().mockImplementation(async () => {
      active.current = false
      return custom
    })
    vi.stubGlobal('window', { guanchao: { dailyJointClocks: audit } })
    expect(await inspectJoint([file(), side], active)).toBeUndefined()
    active.current = true
    const first = inspectJoint([file(), side], active)
    active.current = false
    expect(await first).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
    active.current = true
    read.mockImplementationOnce(async () => {
      active.current = false
      return new ArrayBuffer(4)
    })
    expect(await inspectJoint([file(), side], active)).toBeUndefined()
    expect(audit).not.toHaveBeenCalled()
    active.current = true
    expect(await inspectJoint([file(), file()], active)).toBeUndefined()
    expect(audit).toHaveBeenCalledTimes(1)
  })
})
