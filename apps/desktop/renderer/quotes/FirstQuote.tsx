import { lazy, Suspense, useId, useRef, useState } from 'react'
import { aShareSymbol } from '@stock/contracts'
import { useDeskQuery } from './useDeskQuery'
import { HomeSnapshot } from './HomeSnapshot'
import WatchDays from './WatchDays'
import './first-quote.css'

const FirstDay = lazy(() => import('./FirstDay'))

export default function FirstQuote({ details }: { details: (code: string) => void }) {
  const [raw, edit] = useState('')
  const code = aShareSymbol(raw)
  const desk = useDeskQuery(code ? [[code]] : [], 'single')
  const {
    prior,
    available,
    now,
    cooldown,
    busy,
    checkingSnapshot,
    previous,
    request,
    clear,
    hasResults,
  } = desk
  const hint = useId()
  const field = useRef<HTMLInputElement>(null)
  const quote = available[0]
  const invalid = Boolean(raw.trim() && !code)
  function change(value: string) {
    clear()
    edit(value)
  }
  return (
    <section className="first-quote" aria-label="首页单查">
      <div className="fq-entry">
        <input
          ref={field}
          value={raw}
          type="text"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          aria-label="首页沪深股票代码"
          aria-describedby={hint}
          aria-invalid={invalid}
          placeholder="输入 6 位代码"
          onChange={e => change(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return
            if (e.key === 'Escape') {
              e.preventDefault()
              change('')
            }
            if (e.key === 'Enter' && !e.altKey && !e.metaKey && !e.shiftKey && !e.ctrlKey) {
              e.preventDefault()
              if (code && !busy && !cooldown) void request()
            }
          }}
        />
        <button
          type="button"
          className="button primary"
          disabled={!code || busy || !!cooldown}
          onClick={() => {
            field.current?.focus({ preventScroll: true })
            void request()
          }}
        >
          {busy && !checkingSnapshot
            ? '查询中…'
            : cooldown
              ? '请等 ' + cooldown + ' 秒'
              : quote
                ? '手动刷新'
                : '首页查价'}
        </button>
      </div>
      <p id={hint} className="fq-hint">
        {invalid
          ? '请输入 6 位沪深 A 股代码，如 600667。不会发送无效内容。'
          : '按回车查日线，向 ashareapi.com 发送' +
            (code ? ' ' + code : '代码') +
            '。延迟行情，仅供个人查看。'}
      </p>
      {prior?.issue && (!busy || checkingSnapshot) && (
        <p role="alert" data-quote-issue={prior.category}>
          {prior.issue}
          {quote ? '保留上次结果。' : '没有填入价格。'}没有自动重试。
        </p>
      )}
      {code && <HomeSnapshot desk={desk} />}
      {quote && (
        <Suspense fallback={<p role="status">正在显示日线…</p>}>
          <FirstDay key={prior?.revision} quote={quote} now={now} previous={previous} />
        </Suspense>
      )}
      {desk.data && (
        <WatchDays key={'days-' + prior?.revision} page={desk.data} previous={previous} now={now} />
      )}
      {(busy || hasResults) && (
        <div className="fq-links">
          <button
            type="button"
            className="button"
            onClick={() => {
              change('')
              field.current?.focus()
            }}
          >
            {busy ? '取消并清空' : '清空单查'}
          </button>
          {code && !busy && (
            <button type="button" className="link" onClick={() => details(code)}>
              带入代码去详查或收藏
            </button>
          )}
        </div>
      )}
    </section>
  )
}
