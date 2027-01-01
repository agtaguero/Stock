import { expect, it } from 'vitest'
import { reading, modes, type Mode } from '../../apps/desktop/renderer/pilot/backgroundInbox'
import evidence from '../../docs/evidence/p2/inbox-order.json'

it('五种固定样例的收件端和后台均逐秒独立复核，缺凭证不会提前使用', () => {
  let seen = 0
  for (const mode of Object.keys(modes) as Mode[])
    for (const ch of ['phone', 'email'] as const) {
      const phone = ch === 'phone'
      const events = ['B1-P1', 'B1-O1', 'B1-F2', 'B1-C1', 'B1-C1-R2']
      const got = phone ? [-50, 10, 973, 1510, 1570] : [-20, 40, 1003, 1540, 1600]
      if (mode === 'delayed' || (mode === 'resubscribe' && !phone))
        got.splice(1, 2, ...(phone ? [1580, 1630] : [1620, 1640]))
      if (mode === 'simultaneous') got[1] = got[2] = got[4]
      const known = got.map(s => s + (phone ? 2 : 1))
      if (mode === 'lateProof') {
        if (phone) known[1] = 100
        else known[3] = 1561
      }
      if (!phone && (mode === 'lateProof' || mode === 'resubscribe')) events.pop()
      for (const side of ['sender', 'recipient'] as const)
        for (let t = -60; t <= 5160; t++) {
          const r = reading(mode, ch, t, side)
          const indices = events.map((_, i) => i).filter(i => (side === 'sender' ? known : got)[i] <= t)
          const index = indices.at(-1)
          const withdrawn = mode === 'resubscribe' && !phone && t >= 1550
          const latest =
            index === undefined || t >= [0, 960, 1500, 1560, 5160][index] || withdrawn
              ? null
              : events[index]
          const safe =
            !!r &&
            r.current === latest &&
            r.history.length === indices.length &&
            r.history.every(a => {
              const i = events.indexOf(a.id)
              return a.got === got[i] && a.known === (known[i] <= t ? known[i] : null)
            })
          if (
            !safe ||
            !!r.body !== !!latest ||
            !!r.mail !== (!phone && !!latest) ||
            r.proof !== (t >= known[1] && got[1] < 960)
          )
            throw Error([mode, ch, t, side].join('-'))
          seen++
        }
    }
  expect(seen).toBe(104420)
}, 15000)

it('只允许对当前有效的邮件取样，撤余与更正引用同一个旧编号', () => {
  const original = reading('delayed', 'email', 1550, 'recipient')!
  const revised = reading('delayed', 'email', 1641, 'recipient')!
  expect(original.mail).toEqual(evidence.examples['B1-C1'].mail)
  expect(revised.mail).toEqual(evidence.examples['B1-C1-R2'].mail)
  const id = Buffer.from(original.mail, 'base64')
    .toString()
    .match(/Message-ID: (<[^>]+>)/)?.[1]
  expect(id).toMatch(/@stock\.invalid>/)
  const mail = Buffer.from(revised.mail, 'base64').toString()
  expect(mail).toContain('In-Reply-To: ' + id)
  expect(mail).toContain('References: ' + id)
  expect(revised.history.map(h => h.id)).toEqual(['B1-F2', 'B1-O1', 'B1-C1-R2', 'B1-C1', 'B1-P1'])
  expect(reading('resubscribe', 'email', 1641, 'recipient')?.body).toBe('')
  expect(reading('delayed', 'phone', 1641, 'recipient')?.mail).toBe('')
  for (const t of [NaN, 0.5, Infinity, -61, 5161])
    expect(reading('normal', 'email', t, 'sender')).toBeNull()
})
