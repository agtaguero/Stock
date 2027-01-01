import type { Locator } from '@playwright/test'

// Only fixed labels and anonymous comparisons leave the installed browser.
export async function inspectSnapshot(panel: Locator, symbol: string) {
  const status = await panel.evaluate((el, symbol) => {
    const section = el.querySelector('.stock-snapshot')
    const text = section?.textContent || ''
    const match = Array.from(section?.querySelectorAll('.stock-check') || [], cell => {
      const label = cell.textContent
      return label === '日线相同'
        ? 1
        : label === '日线不同'
          ? 2
          : label === '日线缺项' || label === '日线精度不同'
            ? 0
            : -1
    })
    const id = section?.querySelector('.stock-stamps strong')?.textContent === symbol
    const day = section?.querySelector('.stock-stamps span')?.textContent?.slice(0, 10)
    const valid = !!day && /^\d{4}-\d\d-\d\d$/.test(day)
    const flags = Array.from(section?.querySelectorAll('.flag') || [], cell => cell.textContent)
    const complete =
      flags.length === 2 && flags.every(t => t?.startsWith('标为') || t?.startsWith('未标'))
    const historical = text.includes('历史快照')
    const latest = text.includes('最新一条')
    const value = section?.querySelector('dd')?.textContent
    const price = !!value && Number(value.replaceAll(',', '')) > 0
    const pin = el.ownerDocument.getElementById('pin-' + symbol + '-price')
    const priceText =
      el.querySelector('[data-testid=online-price]')?.textContent ??
      el.querySelector('.fq-result header strong')?.textContent ??
      (pin && el.contains(pin) ? pin.querySelector('b')?.textContent : undefined)
    const equal = latest && value === priceText?.replace(/ 元$/, '')
    const sampled = text.includes('采样时刻未核实')
    const credit = text.includes('数据来自赢麻了开放平台')
    const bounded =
      text.includes('不能确认当前可交易') &&
      text.includes('回显六位代码') &&
      text.includes('按自然日缓存')
    return { id, valid, complete, historical, latest, price, equal, sampled, credit, bounded, match }
  }, symbol)
  if (
    !status.id ||
    !status.valid ||
    !status.credit ||
    !status.bounded ||
    status.match.includes(-1) ||
    status.match.length !== 3 ||
    (status.latest && status.price && status.equal !== (status.match[0] === 1))
  )
    throw Error('Unverified snapshot')
  return status
}
