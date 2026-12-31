// Static DOM helpers shared by the desktop panel and the standalone phone page.
import { type Outcome } from './cohortLedger'
import type { Value } from './quarterLedger'
export const status: Record<Outcome, string> = {
  failed: '投递失败',
  unconfirmed: '送达未证实',
  expired: '等待后失效',
  no_position: '无可卖持仓',
  no_cash: '资金不足',
  unfilled: '委托未成交',
  partial: '部分成交',
  complete: '全部成交',
  no_source_order: '原队未委托',
}
export const yen = (n: Value, signed = false) =>
  n === null
    ? '—'
    : (n < 0 ? '−' : signed && n > 0 ? '+' : '') +
      Math.floor(Math.abs(n) / 100).toLocaleString('zh-CN') +
      '.' +
      String(Math.abs(n) % 100).padStart(2, '0')
export const pct = (n: Value) => (n === null ? '—' : (n / 100).toFixed(2) + '%')
export const dayText = (s: string) => (s === 'OPEN' ? '期初' : s.slice(5))
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', label?: string) {
  const node = document.createElement(tag)
  if (cls) node.className = 'qr-' + cls
  if (label !== undefined) node.textContent = label
  return node
}
export function box(cls: string, ...children: (Node | string)[]) {
  const root = el('div', cls)
  root.append(...children)
  return root
}
export function button(label: string, action: () => void, cls = 'button') {
  const item = el('button', cls, label)
  item.type = 'button'
  item.addEventListener('click', action)
  return item
}
export function field(title: string, value: string) {
  return box('pair', el('span', 'sub', title), el('b', '', value))
}
export function paragraph(text: string, cls = 'hint') {
  return el('p', cls, text)
}
export function title(text: string) {
  return el('h4', 'heading', text)
}
export function details(label: string, ...content: HTMLElement[]) {
  const section = el('details', 'more')
  section.append(el('summary', '', label), ...content)
  return section
}
export function choice<T extends string | number>(
  label: string,
  values: readonly T[],
  initial: T,
  format: (v: T) => string,
  fn: (next: T) => void,
) {
  const root = el('label', 'choice')
  const select = el('select')
  select.setAttribute('aria-label', label)
  for (const value of values) {
    const option = el('option', '', format(value))
    option.value = String(value)
    option.selected = value === initial
    select.append(option)
  }
  select.addEventListener('change', () => {
    const picked = values.find(v => String(v) === select.value)
    if (picked !== undefined) fn(picked)
  })
  root.append(el('span', 'sub', label), select)
  return root
}
