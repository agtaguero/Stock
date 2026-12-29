import { useState } from 'react'
import { Check, ChevronRight, Trash2 } from 'lucide-react'
import { IconButton, Row, Segmented, Sheet } from '@stock/ui'
import { change, percent, price } from '@stock/charts'
import type { Alert, LinkMode, MarketEvent } from '@stock/contracts'
import { openSettings, useDesktop } from '../stores/session'
import type { Layer } from '../stores/selection'
import { Manage, SearchSheet } from './Search'
import { ClockSheet, CompareSheet, DataTable, Indicators } from './ChartSheets'
import { tone } from '../workspaces/market/Market'
import './overlays.css'

function Appearance() {
  const d = useDesktop()
  const c = d.config
  return <Sheet title="外观与快捷键" onClose={d.close} actions={<>
    <button className="link" onClick={()=>d.open('windows')}>多屏与副窗</button>
    <span className="spacer"/><button className="button primary" onClick={d.close}>完成</button>
  </>}>
    <Row name="主题"><Segmented label="主题" value={c.theme} options={[['light','浅色'],['dark','深色'],['system','随系统']]}
      onChange={theme=>d.configure({...c,theme})}/></Row>
    {d.view.replay && <p className="muted">正在回看。退出回看后使用所选主题。</p>}
    <Row name="文字"><Segmented label="文字大小" value={c.text===130?'large':'normal'} options={[['normal','100%'],['large','130%']]}
      onChange={value=>d.configure({...c,text:value==='large'?130:100})}/></Row>
    <label className="check-row"><input type="checkbox" checked={c.reduced}
        onChange={e=>d.configure({...c,reduced:e.target.checked})}/>减少动态效果</label>
    <h3>键盘操作</h3>
    {[
      ['搜索股票、结论和设置','Ctrl K'],['切换工作区','Ctrl 1 – 4'],['外观与快捷键','Ctrl ,'],
      ['切换自选股','↑ ↓'],['查看为什么','W'],['比较自选','空格'],
      ['前后一分钟','← →'],['前后一秒','Alt ← →'],['相邻事件或观察点','Shift ← →'],['逐层返回','Esc'],
    ].map(([action,key])=><Row key={key} name={action}><kbd>{key}</kbd></Row>)}
  </Sheet>
}

const rules = {price:'价格',change:'涨跌幅',volume:'成交量'}
const units = {price:'元',change:'%',volume:'股'}
function AlertSheet() {
  const d=useDesktop()
  const q=d.current
  const [metric, setMetric]=useState<Alert['metric']>('price')
  const [once, setOnce]=useState(true)
  const [direction, setDirection]=useState<Alert['direction']>('above')
  const [value,setValue]=useState('')
  const [error,warn]=useState('')
  const alerts=d.prefs?.alerts ?? []
  const here=alerts.filter(a=>a.symbol===q?.symbol)
  const disabled=d.saving || d.view.replay || !q
  const basis=metric==='volume'?d.item?.volume:metric==='price'?q?.price:q && Number(change(q.price,q.prevClose).toFixed(2))
  async function apply(entries:Alert[]) {
    const ok=await d.save({alerts:entries})
    warn(ok?'':'未能保存，请重新打开核对。')
    return ok
  }
  return <Sheet title={(q?.name ?? '')+' · 提醒'} onClose={d.close}
      description="只在演示播放时检查越线，触发后在本窗口显示测试通知。回看不会触发提醒。"
      actions={<button className="button primary" onClick={d.close}>完成</button>}>
    <h3>已保存的规则</h3>
    {here.length===0 && <p className="muted">这只股票还没有提醒。</p>}
    {here.map(a=><div className="manage-row" key={a.id}>
      <label className="check-row"><input type="checkbox" checked={a.enabled} disabled={disabled} onChange={()=>
        void apply(alerts.map(x=>x.id===a.id?{...x,enabled:!x.enabled}:x))}/>
        {rules[a.metric]} {a.direction==='above'?'上穿':'下穿'} {a.value} {units[a.metric]} {(a as Alert&{once?:boolean}).once === false?'每次':'仅首次'}
      </label>
      <span className="spacer"/>
      <IconButton label={'删除提醒 '+a.value} disabled={disabled}
        onClick={()=>void apply(alerts.filter(x=>x.id!==a.id))}><Trash2 size={14}/></IconButton>
    </div>)}
    {!d.view.replay && <>
      <h3>新建规则</h3>
      <Segmented label="条件" value={metric} options={[['price','价格'],['change','涨跌幅'],['volume','成交量']]}
        onChange={next=>{setMetric(next);setValue('')}}/>
      <form className="group-form" onSubmit={async e=>{
        e.preventDefault()
        if(!q || disabled)return
        const entry:Alert&{once:boolean}={once,symbol:q.symbol,metric,direction,value:Number(value),enabled:true,id:crypto.randomUUID()}
        if(await apply([...alerts,entry]))setValue('')
      }}>
        <select aria-label="触发方向" value={direction} onChange={e=>setDirection(e.target.value as Alert['direction'])}>
          <option value="above">上穿</option><option value="below">下穿</option>
        </select>
        <input type="number" aria-label={rules[metric]+'阈值'} min={metric==='change'?-1e14:0} max={1e14} step={metric==='volume'?1:0.01}
            required value={value} placeholder={'当前 '+ (basis ?? '—')} onChange={e=>setValue(e.target.value)}/>
        <span>{units[metric]}</span>
        <button className="button primary" type="submit" disabled={disabled || alerts.length>=200}>添加</button>
      </form>
      <label className="check-row"><input type="checkbox" checked={once} onChange={e=>setOnce(e.target.checked)}/>仅首次穿越</label>
      <p className="muted">单次提醒触发后，可删除并重新创建。</p>
      {alerts.length>=200 && <p className="muted">此库已保存 200 条规则，请先删除不再使用的规则。</p>}
    </>}
    {error && <p className="warning" role="alert">{error}</p>}
  </Sheet>
}

const modes=[['follow','跟随主窗'],['symbol','锁定证券'],['time','锁定时间']] as const
function Windows() {
  const d=useDesktop()
  const [mode,select]=useState<LinkMode>(d.windows ?? 'follow')
  const explanation={follow:'主窗口切换股票或时间时一起更新。',symbol:'保持本窗选定的股票，时间跟随主窗口。',time:'保持本窗观察时刻，股票跟随主窗口。'}
  return <Sheet title="多屏与副窗" onClose={d.close} actions={<>
    <button className="link" onClick={d.close}>取消</button><span className="spacer"/>
    <button className="button primary" disabled={!d.current} onClick={()=>{d.changeLink(mode);d.clear()}}>
      {d.windows?'应用':'新开副窗'} · {modes.find(row=>row[0]===mode)?.[1]}
    </button>
  </>}>
    <p className="muted">{d.current?d.current.name+' · '+d.at+' · 演示行情':'请先选择股票。'}</p>
    <div className="panel"><Segmented label="联动方式" value={mode} options={modes} onChange={select}/></div>
    <p>{explanation[mode]}</p>
    <p className="muted">副窗只接收主窗的选择。可将副窗移至另一块屏幕。</p>
  </Sheet>
}

function EventList({layer}:{layer:Layer}) {
  const d=useDesktop()
  const events=layer.events ?? d.item?.events ?? []
  const [index,select]=useState(0)
  return <Sheet title={layer.name==='tracks'?'演示轨道':'事件记录'} onClose={d.close}
      description={(d.current?.name ?? '')+' · 截至 '+d.at+' · 上海时间'}>
    {!events.length && <p className="muted">截至此时没有可用事件。</p>}
    {events.map((event,i)=><button key={event.time+event.title} className="event-choice"
      data-first={i===0 || undefined} tabIndex={index===i?0:-1} aria-current={index===i} onFocus={()=>select(i)}
      onClick={()=>d.open('source',{event})}
      onKeyDown={e=>{
        const delta={ArrowRight:1,ArrowLeft:-1,ArrowUp:-1,ArrowDown:1}[e.key]
        if (!delta)return
        e.preventDefault()
        const next=delta>0?e.currentTarget.nextElementSibling:e.currentTarget.previousElementSibling
        if(next instanceof HTMLButtonElement)next.focus()
      }}>
      <span><time>{event.time}</time><strong>{event.title}</strong><span>{event.description}</span></span>
      <ChevronRight size={14}/>
    </button>)}
    {layer.name==='tracks' && <button className="link" onClick={()=>d.navigate('teams','演示轨道')}>查看团队记录 <ChevronRight size={13}/></button>}
  </Sheet>
}

function Source({event}:{event?:MarketEvent}) {
  const d=useDesktop()
  return <Sheet title={event?.title ?? '资料来源'} onClose={d.close} description={d.current?.name+' · 演示资料'}>
    {event ? <>
      <h3>可见时间 · {event.time}</h3>
      <p>{event.description}</p>
      {event.time.startsWith(d.snapshot?.date ?? '') && <div className="panel">
        <button className="button" onClick={()=>d.jump(event.time.slice(-8),'事件记录')}>回到 {event.time.slice(-8)}</button>
      </div>}
    </> : <>
      <h3>已披露财务数据</h3>
      {d.item?.financials.map(row=><Row key={row.label} name={row.label}>{row.value}</Row>)}
      <Row name="报告期">{d.item?.financials.at(0)?.date ?? '—'}</Row>
    </>}
    <h3>记录口径</h3>
    <p className="muted">本机离线样本，时间按上海时区。证券、公告及研究记录均为虚构。</p>
  </Sheet>
}

function Content({layer}:{layer:Layer}) {
  const d=useDesktop()
  const item=d.item
  switch(layer.name){
    case 'search':return <SearchSheet/>
    case 'manage':return <Manage symbol={layer.symbol}/>
    case 'appearance':return <Appearance/>
    case 'clock':return <ClockSheet/>
    case 'table':return <DataTable/>
    case 'indicators':return <Indicators/>
    case 'compare':return <CompareSheet/>
    case 'alerts':return <AlertSheet/>
    case 'windows':return <Windows/>
    case 'events':case 'tracks':return <EventList layer={layer}/>
    case 'source':return <Source event={layer.event}/>
    case 'order':case 'topic':case 'summary':{
      const order=layer.name==='order'
      return <Sheet title={order?'主模拟账户 · 委托记录':'研究记录'} onClose={d.close}
          description={d.current?.name+' · 演示 · 截至 '+d.at}
          actions={<button className="button primary" onClick={()=>d.navigate(order?'accounts':'teams','为什么')}>{order?'去账户':'去团队'}</button>}>
        <h3>{item?.reason}</h3>
        {order && <Row name="市场现价">{price(item?.quote.price ?? 0)} 元</Row>}
        {item?.evidence.map((text,i)=><p key={i}>{text}</p>)}
        {item?.events.filter(e=>e.kind===(order?'order':'research')).map(event=>
          <button key={event.time} className="event-choice" onClick={()=>d.open('source',{event})}>
            <span><time>{event.time}</time><strong>{event.title}</strong></span><ChevronRight size={15}/>
          </button>)}
        <p className="muted">只读演示，不会发出真实委托或启动研究。</p>
      </Sheet>
    }
    case 'market':return <Sheet title="大盘" onClose={d.close} description={'演示样本 · '+d.at}>
      <h3>指数</h3>
      {d.snapshot?.indices.map(q=><Row name={q.name} key={q.symbol}>{price(q.price)}　<span className={tone(q.price-q.prevClose)}>{percent(change(q.price,q.prevClose))}</span></Row>)}
      <h3>样本内涨跌</h3>
      <Row name="上涨">{d.quotes.filter(q=>q.price>q.prevClose).length} 只</Row>
      <Row name="平盘">{d.quotes.filter(q=>q.price===q.prevClose).length} 只</Row>
      <Row name="下跌">{d.quotes.filter(q=>q.price<q.prevClose).length} 只</Row>
      <button className="link" onClick={()=>d.open('search')}>浏览演示证券 <ChevronRight size={13}/></button>
    </Sheet>
    case 'workspace':return <Sheet title="切换自选库" onClose={d.close} description="两个库的分组和提醒分开保存。目前仅提供离线演示证券。">
      {([['personal','个人自选','从空白列表开始'],['demo','体验演示','查看虚构行情和研究轨道']] as const).map(([library,name,description])=>
        <button key={library} className="event-choice" onClick={()=>library===d.library?d.close():d.changeLibrary(library)}>
          <span><strong>{name}</strong><span>{description}</span></span>
          {d.library===library?<Check size={16}/>:<ChevronRight size={16}/>}
        </button>)}
    </Sheet>
    case 'more':case 'diagnostics':return <Sheet title="更多操作" onClose={d.close}>
      {([['clock','演示与回看'],['compare','比较'],['indicators','指标'],['table','图表数据表'],['events','查看事件'],
        ['alerts','设置提醒'],['windows','多屏与副窗'],['manage','管理自选与分组'],['appearance','外观与快捷键'],['workspace','切换自选库']] as const)
        .filter(([name])=>d.current || ['manage','appearance','workspace'].includes(name))
        .map(([name,label])=><button key={name} className="menu-row" onClick={()=>d.open(name)}>{label}<ChevronRight size={14}/></button>)}
      <button className="menu-row" onClick={()=>{d.clear();openSettings()}}>后台与数据设置<ChevronRight size={14}/></button>
    </Sheet>
  }
}

export function Overlays() {
  const d = useDesktop()
  return d.layers.map((layer,i)=><Content key={i+layer.name} layer={layer}/>)
}
