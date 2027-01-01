import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  FolderPlus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { IconButton, Sheet } from '@stock/ui'
import { change, percent, price } from '@stock/charts'
import type { Group, Quote, SearchEvent } from '@stock/contracts'
import { focusAt, openLocal, openSettings, useDesktop } from '../stores/session'
import { move, visibleEvent, workspaces } from '../stores/selection'
import { lookup } from '../quotes/symbols'
import { pilotSearch } from '../pilot/navigation'
import { tone } from '../workspaces/market/Market'

const fileActions = ['整表核对', '双向核对', '核对文件', '两份日线', '文件对比']
const modelActions = ['模型核验', 'Ollama', 'llama.cpp']

export function SearchSheet({ activeRow = 0 }: { activeRow?: number }) {
  const d = useDesktop()
  const keyword = d.query.trim().toLocaleLowerCase('zh-CN')
  const includes = (s: string) => s.toLocaleLowerCase('zh-CN').includes(keyword)
  const results = d.quotes.filter(q => includes(q.name) || includes(q.symbol))
  // Search only the records available on this confirmed frame. User queries
  // stay here even if a separate server supplied the underlying demo.
  const index =
    d.snapshot?.discoveries ??
    d.data.flatMap(row => row.events.map(event => ({ event, symbol: row.quote.symbol })))
  const hits =
    keyword && d.snapshot?.at === d.at
      ? index
          .filter(
            ({ event, symbol }) =>
              visibleEvent(event, d.snapshot!.date + ' ' + d.at) &&
              d.quotes.some(q => q.symbol === symbol) &&
              (includes(event.title) ||
                includes(event.description) ||
                (event.title.startsWith('一分钟成交') && includes('10:32 放量'))),
          )
          .reverse()
      : []
  const localCode =
    !d.view.replay && /^\d{6}(?:\.(?:sh|sz|bj))?$/.test(keyword) ? keyword.toUpperCase() : ''
  const onlineCode = lookup(keyword)
  const actions = [
    ...workspaces.map(([area, name]) => ({ name, run: () => d.navigate(area, '搜索', id(selected)) })),
    { name: '外观与快捷键', run: () => d.open('appearance') },
    {
      name: '后台与数据设置',
      run: () => {
        d.clear()
        openSettings()
      },
    },
    ...(!d.windows
      ? [
          ...(!d.view.replay
            ? [
                {
                  name: '查看真实行情' + (onlineCode ? ' · ' + onlineCode : ''),
                  aliases: ['沪深', 'A股', '联网', '延迟行情', ...(onlineCode ? [keyword] : [])],
                  run: () => d.open('quotes', { symbol: onlineCode }),
                },
                {
                  name: '按名称找代码 · 沪深股票',
                  aliases: ['查简称', '股票名录', '股票名称', '按名称查股'],
                  run: () => d.open('quotes', { quoteStart: 'names' }),
                },
                {
                  name: '沪深收盘表 · 历史行情',
                  aliases: ['全市场收盘', '收盘价表', '查一天行情', '盘后涨跌'],
                  run: () => d.open('quotes', { quoteStart: 'table' }),
                },
                {
                  name: 'B 队提醒延迟 · 四档模拟',
                  aliases: ['B队提醒延迟', '手机邮件对照', '四档等待', '延迟实验'],
                  run: () => d.open('quick-delay'),
                },
              ]
            : []),
          ...(localCode
            ? [
                {
                  name: '在本机历史日线查找 ' + localCode,
                  run: () => {
                    d.clear()
                    openLocal(localCode)
                  },
                },
              ]
            : []),
          {
            name: '本机日线导入与模型核验',
            aliases: [
              '本机接入',
              '历史日线',
              ...fileActions,
              '导入数据',
              'CSV',
              'JSON',
              'Tushare',
              'BaoStock',
              ...modelActions,
            ],
            run: () => {
              d.clear()
              const mode =
                keyword.length >= 2 && fileActions.some(includes) && keyword !== '日线'
                  ? 'files'
                  : keyword.length >= 2 && modelActions.some(includes)
                    ? 'probe'
                    : 'day'
              openLocal('', mode)
            },
          },
          {
            name: '本机利润表核对',
            aliases: [
              '归母净利润',
              '财报核对',
              '财务报表',
              '每股收益',
              'Tushare income',
              'n_income_attr_p',
            ],
            run: () => {
              d.clear()
              openLocal('', 'income')
            },
          },
          { name: '研究后台 · 离线演练', run: () => d.open('research') },
          ...(!d.view.replay
            ? pilotSearch.map(({ page, name, aliases }) => ({
                name,
                aliases,
                run: () => d.open('pilot', { pilot: page }),
              }))
            : []),
        ]
      : []),
    { name: '管理自选与分组', run: () => d.open('manage') },
    { name: '演示与个人库', run: () => d.open('workspace') },
    ...(d.item
      ? [
          { name: '设置提醒', run: () => d.open('alerts') },
          {
            name: '研究结论与依据',
            run: () => {
              d.clear()
              d.side('why')
            },
          },
          { name: '回看时间', run: () => d.open('clock') },
          { name: '多屏与副窗', run: () => d.open('windows') },
        ]
      : []),
  ].filter(a => includes(a.name) || ('aliases' in a && a.aliases?.some(includes)))
  const [row, setSelected] = useState(activeRow)
  const [adding, setAdding] = useState('')
  const length = results.length + hits.length + actions.length
  const selected = row < length ? row : 0
  const group = d.groups[d.view.group]
  const id = (i: number) => 'search-row-' + i
  const composition = useRef(false)
  const [draft, edit] = useState(d.query)
  useEffect(() => {
    document.getElementById(id(selected))?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  function inspect(hit: SearchEvent, index: number) {
    d.remember('搜索', id(index))
    d.clear()
    d.setLeftOpen(false)
    const experiment = hit.event.title === 'B 队策略未过线'
    d.update({
      symbol: hit.symbol,
      compared: [],
      workspace: experiment ? 'experiments' : 'market',
      trialTab: 'result',
      period: '1d',
      side: hit.event.kind === 'announcement' ? 'facts' : 'why',
    })
    if (experiment) focusAt('experiment-cost', 'why-button')
    else d.open('source', { event: hit.event })
  }
  function choose(q: Quote) {
    d.remember('搜索', id(results.indexOf(q)))
    d.clear()
    d.update({ symbol: q.symbol, compared: [], workspace: 'market', period: '1d' })
    d.setLeftOpen(false)
    focusAt('watch-' + q.symbol, 'why-button')
  }
  return (
    <Sheet title="搜索" className="search-sheet" onClose={d.close}>
      <div className="search-field">
        <Search size={18} />
        <input
          data-first
          type="text"
          role="combobox"
          aria-label="搜索股票、结论、设置"
          aria-autocomplete="list"
          aria-controls="search-list"
          aria-expanded="true"
          aria-activedescendant={length ? id(selected) : undefined}
          placeholder="搜索名称、代码、策略或结论"
          value={draft}
          maxLength={100}
          onCompositionStart={() => {
            composition.current = true
          }}
          onCompositionEnd={e => {
            composition.current = false
            d.setQuery(e.currentTarget.value)
            setSelected(0)
          }}
          onChange={e => {
            edit(e.target.value)
            if (!composition.current) {
              d.setQuery(e.target.value)
              setSelected(0)
            }
          }}
          onKeyDown={e => {
            if (composition.current || e.nativeEvent.isComposing || !length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setSelected((selected + (e.key === 'ArrowDown' ? 1 : -1) + length) % length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              document.getElementById(id(selected))?.click()
            }
          }}
        />
        {draft && (
          <IconButton
            label="清空搜索"
            onClick={() => {
              edit('')
              d.setQuery('')
              setSelected(0)
            }}
          >
            <X size={13} />
          </IconButton>
        )}
      </div>
      <div
        className="search-results"
        role="listbox"
        id="search-list"
        aria-label="搜索结果"
        onFocus={e => {
          const entry = e.target.closest('[role=option]')
          if (entry) setSelected(Number(entry.id.slice('search-row-'.length)))
        }}
        onKeyDown={e => {
          if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !length) return
          e.preventDefault()
          const next = (selected + (e.key === 'ArrowDown' ? 1 : -1) + length) % length
          setSelected(next)
          document.getElementById(id(next))?.focus({ preventScroll: true })
        }}
      >
        {results.length > 0 && (
          <h4>
            演示证券 · {d.snapshot?.date} {d.at}
          </h4>
        )}
        {results.map((q, i) => {
          const watched = group?.symbols.includes(q.symbol)
          return (
            <div
              className={'result-item' + (selected === i ? ' selected' : '')}
              key={q.symbol}
              onMouseMove={() => setSelected(i)}
            >
              <button id={id(i)} role="option" aria-selected={selected === i} onClick={() => choose(q)}>
                <strong>{q.name}</strong>
                <span className="muted">{q.symbol}</span>
                <span className="spacer" />
                <span>{price(q.price)}</span>
                <span className={tone(q.price - q.prevClose)}>
                  {percent(change(q.price, q.prevClose))}
                </span>
              </button>
              {!d.view.replay && (
                <IconButton
                  label={(watched ? '移除自选 ' : '加入自选 ') + q.name}
                  disabled={d.saving}
                  onClick={async () => {
                    setAdding(q.symbol)
                    if ((await d.star(q.symbol)) && !watched) choose(q)
                    setAdding('')
                  }}
                >
                  {watched ? <Check size={15} /> : adding === q.symbol ? '…' : <Plus size={15} />}
                </IconButton>
              )}
            </div>
          )
        })}
        {hits.length > 0 && <h4>演示记录 · 截至 {d.at}</h4>}
        {hits.map(({ symbol, event }, j) => {
          const i = results.length + j
          const q = d.quotes.find(q => q.symbol === symbol)
          return (
            <div
              key={event.eventId}
              className={'result-item' + (selected === i ? ' selected' : '')}
              onMouseMove={() => setSelected(i)}
            >
              <button
                className="result-record"
                role="option"
                id={id(i)}
                aria-selected={selected === i}
                onClick={() => inspect({ symbol, event }, i)}
              >
                <div>
                  <strong>{event.title}</strong>
                  <small>
                    {q?.name}　{event.time.slice(5)}　{event.description}
                  </small>
                </div>
                <ChevronRight size={13} />
              </button>
            </div>
          )
        })}
        {actions.length > 0 && <h4>工作区与操作</h4>}
        {actions.map((action, j) => {
          const i = results.length + hits.length + j
          return (
            <div
              className={'result-item' + (selected === i ? ' selected' : '')}
              key={action.name}
              onMouseMove={() => setSelected(i)}
            >
              <button role="option" id={id(i)} onClick={action.run} aria-selected={selected === i}>
                {action.name}
                <span className="spacer" />
                <ChevronRight size={13} />
              </button>
            </div>
          )
        })}
        {!length && (
          <p className="muted">没有匹配结果。可搜索演示证券、当前时刻可见的记录或本机操作。</p>
        )}
      </div>
      <div className="search-help">
        <kbd>↑</kbd> <kbd>↓</kbd> 选择　<kbd>Enter</kbd> 打开　<kbd>Esc</kbd> 返回
      </div>
    </Sheet>
  )
}

export function Manage({ symbol }: { symbol?: string }) {
  const d = useDesktop()
  const [groups, set] = useState<Group[]>(() => d.groups.map(g => ({ ...g, symbols: [...g.symbols] })))
  const [index, choose] = useState(d.view.group)
  const [editing, edit] = useState(false)
  const [adding, add] = useState(false)
  const [name, rename] = useState('')
  const [remove, confirm] = useState(false)
  const [error, warn] = useState('')
  const group = groups[index]
  const readOnly = d.view.replay
  const byId = new Map(d.quotes.map(q => [q.symbol, q]))
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (editing || adding) field.current?.focus()
  }, [editing, adding])
  useEffect(() => {
    if (symbol) document.getElementById('edit-' + symbol)?.scrollIntoView({ block: 'center' })
  }, [symbol])
  if (!group)
    return (
      <Sheet title="自选分组" onClose={d.close}>
        <p>正在读取自选，请稍候。</p>
      </Sheet>
    )
  function apply(symbols: string[]) {
    set(groups.map((g, i) => (i === index ? { ...g, symbols } : g)))
  }
  function saveName() {
    const clean = name.trim()
    if (!clean || groups.some((g, i) => (adding || i !== index) && g.name === clean)) {
      warn('请输入不重复的分组名。')
      return
    }
    if (adding) {
      set([...groups, { name: clean, symbols: [] }])
      choose(groups.length)
    } else set(groups.map((g, i) => (i === index ? { ...g, name: clean } : g)))
    warn('')
    edit(false)
    add(false)
  }
  const sorted = (field: 'name' | 'price' | 'change') => {
    const value = (q: Quote) => (field === 'price' ? q.price : change(q.price, q.prevClose))
    apply(
      [...group.symbols].sort((a, b) => {
        const aq = byId.get(a),
          bq = byId.get(b)
        if (!aq || !bq) return 0
        if (field === 'name') return aq.name.localeCompare(bq.name, 'zh-CN')
        return value(bq) - value(aq)
      }),
    )
  }
  async function submit(search = false) {
    if (readOnly) {
      d.chooseGroup(index)
      d.close()
      return
    }
    const target = group.symbols.includes(d.view.symbol) ? d.view.symbol : (group.symbols[0] ?? '')
    if (!(await d.setGroups(groups, index, target))) {
      warn('保存失败。请重新打开分组核对后台记录。')
      return
    }
    d.clear()
    if (search) d.open('search')
  }
  return (
    <Sheet
      title="自选与分组"
      onClose={d.close}
      className="manage-sheet"
      actions={
        <>
          <button className="link" onClick={d.close}>
            取消
          </button>
          <span className="spacer" />
          {!readOnly && (
            <button
              className="button"
              onClick={() => void submit(true)}
              disabled={editing || adding || d.saving}
            >
              保存并加股
            </button>
          )}
          <button
            className="button primary"
            onClick={() => void submit()}
            disabled={editing || adding || d.saving}
          >
            {readOnly ? '查看分组' : '保存'}
          </button>
        </>
      }
    >
      <div className="group-picker">
        {groups.map((g, i) => (
          <button
            key={i}
            className={'button' + (index === i ? ' primary' : '')}
            onClick={() => {
              choose(i)
              edit(false)
              add(false)
              confirm(false)
              warn('')
            }}
          >
            {g.name} {g.symbols.length}
          </button>
        ))}
        {!readOnly && groups.length < 50 && (
          <button
            className="button"
            onClick={() => {
              add(true)
              edit(false)
              rename('')
              confirm(false)
            }}
          >
            <FolderPlus size={14} />
            新建分组
          </button>
        )}
      </div>
      {(adding || editing) && (
        <form
          className="group-form"
          onSubmit={e => {
            e.preventDefault()
            saveName()
          }}
        >
          <input
            ref={field}
            value={name}
            placeholder="分组名称"
            aria-label="分组名称"
            maxLength={30}
            onChange={e => rename(e.target.value)}
          />
          <button className="button primary" type="submit">
            确定
          </button>
          <button
            className="button"
            type="button"
            onClick={() => {
              add(false)
              edit(false)
              warn('')
            }}
          >
            取消
          </button>
        </form>
      )}
      {error && <p className="warning">{error}</p>}
      {readOnly ? (
        <p className="muted">回看期间仅可切换分组。</p>
      ) : (
        <div className="sort-options">
          <button onClick={() => sorted('change')}>涨幅 ↓</button>
          <button onClick={() => sorted('price')}>价格 ↓</button>
          <button onClick={() => sorted('name')}>名称</button>
          <span className="spacer" />
          <button
            onClick={() => {
              edit(true)
              add(false)
              rename(group.name)
              confirm(false)
            }}
          >
            重命名
          </button>
          {groups.length > 1 && <button onClick={() => confirm(true)}>删除分组</button>}
        </div>
      )}
      {remove && (
        <div className="confirm-remove">
          <p>从此库删除「{group.name}」和组内自选？其他分组不受影响。</p>
          <button className="button" onClick={() => confirm(false)}>
            保留
          </button>
          <button
            className="button primary"
            onClick={() => {
              set(groups.filter((_, i) => i !== index))
              choose(0)
              confirm(false)
            }}
          >
            确认删除
          </button>
        </div>
      )}
      {group.symbols.map((id, i) => {
        const q = byId.get(id)
        const name = q?.name ?? id
        return (
          <div className={'manage-row' + (symbol === id ? ' selected' : '')} key={id} id={'edit-' + id}>
            <strong>{name}</strong>
            <span className="muted small">{id}</span>
            <span className="spacer" />
            {!readOnly && (
              <>
                {groups.length > 1 && (
                  <select
                    aria-label={name + ' 移至分组'}
                    value={index}
                    onChange={e => {
                      const next = Number(e.target.value)
                      set(
                        groups.map((g, j) =>
                          j === index
                            ? { ...g, symbols: g.symbols.filter(x => x !== id) }
                            : j === next && !g.symbols.includes(id)
                              ? { ...g, symbols: [...g.symbols, id] }
                              : g,
                        ),
                      )
                    }}
                  >
                    {groups.map((g, j) => (
                      <option key={j} value={j}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                )}
                <IconButton
                  label={'上移 ' + name}
                  disabled={!i}
                  onClick={() => apply(move(group.symbols, i, i - 1))}
                >
                  <ArrowUp size={15} />
                </IconButton>
                <IconButton
                  label={'下移 ' + name}
                  disabled={i === group.symbols.length - 1}
                  onClick={() => apply(move(group.symbols, i, i + 1))}
                >
                  <ArrowDown size={15} />
                </IconButton>
                <IconButton
                  label={'移除 ' + name}
                  onClick={() => apply(group.symbols.filter(x => x !== id))}
                >
                  <Trash2 size={14} />
                </IconButton>
              </>
            )}
          </div>
        )
      })}
      {!group.symbols.length && <p className="muted">这个分组还没有自选。保存后可通过搜索加入。</p>}
    </Sheet>
  )
}
