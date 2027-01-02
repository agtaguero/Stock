import { lazy, memo, Suspense } from 'react'
import { CalendarRange, ChevronDown } from 'lucide-react'
import type { QuoteGroup } from '@stock/contracts'
import { useFreshDetails } from './useFreshDetails'
import './watch-days.css'

const WatchInterval = lazy(() => import('./WatchInterval'))

export default memo(function WatchDays({
  page,
  previous,
  now,
}: {
  page: QuoteGroup
  previous: boolean
  now: number
}) {
  const visit = useFreshDetails()
  return (
    <details className="wi-review" open={visit.open} onToggle={visit.onToggle}>
      <summary onClick={visit.onClick}>
        <b>
          <CalendarRange size={15} aria-hidden />
          本页区间对照
        </b>
        <span>{previous ? '上次结果 · ' : ''}未复权日线 · 不含查询当天</span>
        <ChevronDown size={15} aria-hidden />
      </summary>
      {visit.open && (
        <div className="wi-body">
          {previous && <p className="wi-warn">保留上次成功结果，未加入在途或失败的查询。</p>}
          {now < page.checkedAt && <p className="wi-warn">本机时钟已回拨，请先核对原查询时间。</p>}
          <Suspense fallback={<p>正在对齐本页日期…</p>}>
            <WatchInterval key={visit.generation} page={page} />
          </Suspense>
        </div>
      )}
    </details>
  )
})
