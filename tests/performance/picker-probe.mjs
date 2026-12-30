// Only for synthetic files in the isolated Linux desktop tests.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Use the same two input events as a generated file payload, without crossing a file picker.
// Source must be the fixture text. Never read the contents of a file from a user's machine.
export async function inlineFixture(input, content) {
  assert.equal(typeof content, 'string')
  const size = Buffer.byteLength(content)
  assert.ok(size > 0 && size <= 4194304)
  const sent = await input.evaluate((element, text) => {
    if (!(
      element instanceof HTMLInputElement &&
      element.type === 'file' &&
      element.isConnected &&
      !element.disabled &&
      !element.value
    ))
      throw new Error('expected a ready and empty fixture picker')
    const data = new DataTransfer()
    const file = new File([text], 'fixture.csv', { type: 'text/csv' })
    data.items.add(file)
    element.files = data.files
    element.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
    return file.size
  }, content)
  assert.equal(sent, size)
}

async function inputTracker(page, cdp) {
  // Avoid returning any DOM node through the probe. Only the deliberate positive control
  // holds strong references. All observations are made after the dialog is closed.
  const refs = await page.evaluateHandle(() => ({ weak: [], held: [] }))
  const mark = (hold = false) =>
    refs.evaluate((bag, keep) => {
      const element = document.querySelector('dialog[open] input[aria-label="选择日线文件 A"]')
      if (!(element instanceof HTMLInputElement && element.type === 'file'))
        throw new Error('cannot find fixture picker')
      bag.weak.push(new WeakRef(element))
      if (keep) bag.held.push(element)
    }, hold)
  const read = async pairs => {
    const dom = await cdp.send('Memory.getDOMCounters')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const counts = await refs.evaluate(bag => {
      const detached = bag.weak.map(ref => ref.deref()).filter(Boolean)
      return {
        observed: bag.weak.length,
        held: bag.held.length,
        present: detached.length,
        attached: detached.filter(node => node.isConnected).length,
        dialogs: document.querySelectorAll('dialog').length,
      }
    })
    assert.equal(counts.observed, pairs)
    assert.ok(counts.present >= counts.held && counts.present <= pairs)
    assert.equal(counts.attached, 0)
    assert.equal(counts.dialogs, 0)
    return {
      ...counts,
      documents: dom.documents,
      nodes: dom.nodes,
      listeners: dom.jsEventListeners,
      heapKiB: Math.round(heap.usedSize / 1024),
    }
  }
  const release = () =>
    refs.evaluate(bag => {
      bag.held.length = 0
    })
  const dispose = () => refs.dispose()
  return { mark, read, release, dispose }
}

export async function observePickers(page, cdp, method, emit) {
  assert.ok(['buffer', 'inline', 'held'].includes(method))
  const tracker = await inputTracker(page, cdp)
  const choose = async (input, file) => {
    if (file.side === 'A') await tracker.mark(method === 'held')
    if (method === 'buffer') await input.setInputFiles(file.buffer)
    else await inlineFixture(input, file.buffer.buffer.toString('utf8'))
  }
  async function observe(stage, pairs) {
    await delay(350)
    await cdp.send('HeapProfiler.collectGarbage')
    const counts = await tracker.read(pairs)
    assert.equal(counts.held, method === 'held' && stage !== 'released' ? pairs : 0)
    emit({ method, stage, pairs, ...counts })
  }
  const run = async (one, check) => {
    try {
      await check()
      await observe('start', 0)
      for (let n = 1; n <= 12; n++) {
        await one()
        if (n === 4 || n === 12) {
          await check()
          await observe('closed', n)
        }
      }
      await tracker.release()
      await check()
      await observe('released', 12)
    } finally {
      await tracker.dispose()
    }
  }
  return { choose, run }
}

// The paired eight-hour exercise never asks for collection until after the last timed reading.
export async function observeSoak(page) {
  const cdp = await page.context().newCDPSession(page)
  const tracker = await inputTracker(page, cdp)
  const finish = async expected => {
    await cdp.send('HeapProfiler.collectGarbage')
    const final = await tracker.read(expected)
    await tracker.dispose()
    await cdp.detach()
    return final
  }
  return { mark: () => tracker.mark(), read: tracker.read, finish, attach: inlineFixture }
}
