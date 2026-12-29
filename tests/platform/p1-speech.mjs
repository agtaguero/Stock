// Called only by desktop-input.mjs inside the dedicated Xvfb + Orca session.
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'

const options = ['研究', '把资料发给模型', '关窗后继续', '额外付费', '网页搜索', '写工具', '模拟操盘']

export async function researchControls(page, key) {
  const panel = page.getByRole('dialog', { name: '研究后台', exact: true })
  const button = name => panel.getByRole('button', { name, exact: true })
  const toggle = name => panel.getByRole('switch', { name, exact: true })
  const focus = async control => {
    await control.focus()
    await expect(control).toBeFocused()
    await page.waitForTimeout(1300)
  }
  await page.keyboard.press('Control+2')
  const entry = page.getByRole('button', { name: '研究后台', exact: true })
  // Orca can leave the browse cursor on the previous page after Ctrl+2.
  // Give it a real keyboard transition from the adjacent team-brief control.
  await focus(page.locator('#team-brief'))
  key('shift+Tab')
  await expect(entry).toBeFocused()
  await page.waitForTimeout(1650)
  key('Return')
  await expect(panel).toBeVisible()
  await expect(button('启动演练')).toBeDisabled()
  await focus(toggle('研究'))
  for (const [index, name] of options.entries()) {
    if (index) {
      key('Tab')
      await expect(toggle(name)).toBeFocused()
      await page.waitForTimeout(1300)
    }
    await expect(toggle(name)).not.toBeChecked()
  }
  await focus(toggle('研究'))
  key('space')
  await expect(toggle('研究')).toBeChecked()
  await page.waitForTimeout(1200)
  await focus(button('只保存'))
  key('Return')
  await expect(panel.locator('.rs-notice')).toContainText('已保存')
  const saved = await page.evaluate(() => window.guanchao.research())
  assert.equal(saved.plan.phase, 'draft')
  assert.equal(saved.plan.jobs.length + saved.charges.length, 0)
  await page.waitForTimeout(1500)
  await focus(button('启动演练'))
  key('Return')
  await focus(button('暂停 A 队'))
  key('Return')
  await expect(panel.locator('.rs-online')).toContainText('已暂停')
  await focus(panel.getByRole('radio', { name: '计划与授权' }))
  key('Return')
  await focus(button('撤回研究'))
  key('Return')
  await expect(button('确认撤回')).toBeVisible()
  await page.waitForTimeout(2100)
  await focus(button('确认撤回'))
  key('Return')
  await expect(panel.locator('.rs-online')).toContainText('已撤权')
  await page.waitForTimeout(1600)
  const done = await page.evaluate(() => window.guanchao.research())
  assert.equal(done.plan.phase, 'revoked')
  assert.ok(Object.values(done.plan.options.permissions).every(v => !v))
  assert.equal(done.requests + done.expenseFen, 0)
}

// Orca 46.1, C.UTF-8. Check only its output to Speech Dispatcher. A label
// in the DOM or an accessibility event on its own cannot pass this check.
export function checkResearch(lines) {
  let cursor = 0
  const next = (name, matches) => {
    const i = lines.findIndex((line, index) => index >= cursor && matches(line))
    assert.ok(i >= cursor, 'Orca did not announce ' + name + ' in order')
    cursor = i + 1
    return i
  }
  const phrase = (...parts) => next(parts.join(' / '), line => parts.every(p => line.includes(p)))
  const start = phrase('研究后台', 'push button')
  for (const name of options) phrase(name + ' switch off')
  phrase('研究 switch off')
  next('research enabled', line => /^on\.?$/.test(line.trim()) || line.includes('研究 switch on'))
  const save = phrase('只保存', 'push button')
  assert.ok(
    !lines
      .slice(start, save)
      .some(line => options.slice(1).some(name => line.includes(name + ' switch on'))),
  )
  phrase('已保存', '未排队')
  phrase('启动演练', 'push button')
  phrase('暂停 A 队', 'push button')
  phrase('撤回研究', 'push button')
  phrase('原计划随即结束', '排队任务取消', '迟到回执只核账')
  phrase('确认撤回', 'push button')
  phrase('已撤回研究', '原计划结束')
  console.log(JSON.stringify({ mode: 'x11', name: 'orca-research', switches: options.length, ok: true }))
}
