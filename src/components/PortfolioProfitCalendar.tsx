import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { dataCenter } from '../lib/api'
import { useAppData, useAppSetting, useAppStateField } from '../lib/data-center/hooks'
import { formatMoney, formatMoneyProfit } from '../lib/format'
import {
  calculatePortfolioDailyProfits,
  preparePortfolioProfitDays,
  summarizePortfolioProfits
} from '../lib/portfolio-profit-calendar'
import { beijingDateKey, marketDateKey } from '../shared/market-hours'
import type { KlineBar } from '../shared/types'
import { AppButton } from './AppButton'
import { AppInput } from './AppFormControls'
import { AppTable, type AppTableColumn } from './AppTable'
import './PortfolioProfitCalendar.css'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'))
const FIRST_MONTH = '0001-01-01'
const NO_BARS = new Map<string, KlineBar[]>()
const NO_PROFITS = new Map<string, number | null>()
const DAY_MS = 86_400_000
type CalendarView = 'day' | 'month'

interface CalendarWeek {
  key: string
  days: (string | undefined)[]
}

function profitClass(value: number): string {
  if (value > 0) return 'is-up'
  if (value < 0) return 'is-down'
  return ''
}

function formatProfit(value: number): string {
  return value === 0 ? formatMoney(value, 'CNY') : formatMoneyProfit(value, 'CNY')
}

function moveMonth(month: string, offset: number): string {
  const date = new Date(month)
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 10)
}

function periodDates(startMonth: string, monthCount: number): string[] {
  const start = Date.parse(startMonth)
  const length = (Date.parse(moveMonth(startMonth, monthCount)) - start) / DAY_MS
  return Array.from({ length }, (_, index) =>
    new Date(start + index * DAY_MS).toISOString().slice(0, 10)
  )
}

function monthWeeks(month: string, dates: readonly string[]): CalendarWeek[] {
  const offset = (new Date(month).getUTCDay() + 6) % 7
  return Array.from({ length: 6 }, (_, week) => ({
    key: String(week),
    days: WEEKDAYS.map((_, index) => dates[week * 7 + index - offset])
  }))
}

function PeriodPicker({
  month,
  currentMonth,
  byMonth,
  onSelect
}: {
  month: string
  currentMonth: string
  byMonth: boolean
  onSelect: (month: string) => void
}) {
  const [year, setYear] = useState(month.slice(0, 4))
  const firstYear = FIRST_MONTH.slice(0, 4)
  const lastYear = currentMonth.slice(0, 4)
  const validYear = /^\d{4}$/.test(year) && year >= firstYear && year <= lastYear
  const moveYear = (offset: number) => setYear(String(Number(year) + offset).padStart(4, '0'))

  return (
    <div
      className="profit-calendar-month-picker"
      role="dialog"
      aria-label={byMonth ? '选择年份' : '选择年月'}
    >
      <div className="profit-calendar-year">
        <AppButton
          variant="icon"
          aria-label="上一年"
          title="上一年"
          disabled={!validYear || year === firstYear}
          onClick={() => moveYear(-1)}
        >
          <ChevronLeft size={17} />
        </AppButton>
        <AppInput
          autoFocus
          aria-label="年份"
          inputMode="numeric"
          maxLength={4}
          placeholder="输入四位年份"
          value={year}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setYear(event.target.value)}
        />
        <AppButton
          variant="icon"
          aria-label="下一年"
          title="下一年"
          disabled={!validYear || year === lastYear}
          onClick={() => moveYear(1)}
        >
          <ChevronRight size={17} />
        </AppButton>
      </div>
      {byMonth ? (
        <AppButton
          className="profit-calendar-year-apply"
          disabled={!validYear}
          onClick={() => onSelect(`${year}-01-01`)}
        >
          查看全年
        </AppButton>
      ) : (
        <div className="profit-calendar-month-options">
          {MONTHS.map((value) => {
            const next = `${year}-${value}-01`
            return (
              <AppButton
                key={value}
                variant="plain"
                aria-pressed={next === month}
                disabled={!validYear || next > currentMonth}
                onClick={() => onSelect(next)}
              >
                {Number(value)}月
              </AppButton>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function PortfolioProfitCalendar({ onClose }: { onClose: () => void }) {
  const watchlist = useAppStateField('watchlist')
  const books = useAppStateField('stockTradingBooks')
  const calendars = useAppSetting('tradingCalendar')
  const rates = useAppSetting('exchangeRates')
  const quotes = useAppData((snapshot) => snapshot.quotesById)
  const now = new Date()
  const today = beijingDateKey(now)
  const usToday = marketDateKey(now, 'US')
  const currentMonth = `${today.slice(0, 7)}-01`
  const [month, setMonth] = useState(currentMonth)
  const [view, setView] = useState<CalendarView>('day')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    key: string
    bars: ReadonlyMap<string, KlineBar[]>
    hasErrors: boolean
  }>()
  const closeButton = useRef<HTMLButtonElement>(null)
  const monthPickerAnchor = useRef<HTMLDivElement>(null)
  const monthPickerButton = useRef<HTMLButtonElement>(null)
  const byMonth = view === 'month'
  const year = month.slice(0, 4)
  const periodStart = byMonth ? `${year}-01-01` : month
  const latestPeriod = byMonth ? `${currentMonth.slice(0, 4)}-01-01` : currentMonth
  const monthCount = byMonth ? 12 : 1
  const dates = useMemo(() => periodDates(periodStart, monthCount), [periodStart, monthCount])
  const stocks = useMemo(
    () =>
      preparePortfolioProfitDays(
        watchlist,
        books,
        dates,
        { CN: today, HK: today, US: usToday },
        calendars,
        rates
      ),
    [watchlist, books, dates, today, usToday, calendars, rates]
  )
  const quoteIds = stocks
    .map(({ quoteId }) => quoteId)
    .sort()
    .join(',')
  const historyDays = (Date.parse(today) - Date.parse(periodStart)) / DAY_MS
  const limit = Math.max(120, Math.ceil((historyDays + 14) / 120) * 120)
  const requestKey = `${quoteIds}:${limit}:${attempt}`
  const history = loaded?.key === requestKey ? loaded : undefined
  const bars = history?.bars ?? NO_BARS
  const loading = Boolean(quoteIds && !history)

  useEffect(() => {
    if (!quoteIds) return
    let active = true
    void Promise.allSettled(
      quoteIds.split(',').map(async (quoteId) => {
        const data = await dataCenter.details
          .kline(quoteId, 'daily', limit, 'none')
          .request(attempt > 0)
        return [quoteId, data.bars] as const
      })
    ).then((results) => {
      if (!active) return
      const byId = new Map<string, KlineBar[]>()
      for (const result of results) {
        if (result.status === 'fulfilled') byId.set(...result.value)
      }
      setLoaded({ key: requestKey, bars: byId, hasErrors: byId.size < results.length })
    })
    return () => {
      active = false
    }
  }, [quoteIds, limit, attempt, requestKey])

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    closeButton.current?.focus()
    return () => previousFocus?.focus()
  }, [])

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (pickerOpen) {
        setPickerOpen(false)
        monthPickerButton.current?.focus()
      } else {
        onClose()
      }
    }
    const closePickerOnOutsidePress = (event: PointerEvent) => {
      if (!monthPickerAnchor.current?.contains(event.target as Node)) setPickerOpen(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    if (pickerOpen) document.addEventListener('pointerdown', closePickerOnOutsidePress)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.removeEventListener('pointerdown', closePickerOnOutsidePress)
    }
  }, [onClose, pickerOpen])

  const profits = useMemo(
    () =>
      loading
        ? NO_PROFITS
        : calculatePortfolioDailyProfits(stocks, bars, quotes, new Date(), calendars, rates),
    [loading, stocks, bars, quotes, calendars, rates]
  )
  const { total, months } = useMemo(() => summarizePortfolioProfits(profits), [profits])
  const canRetry = total.hasMissingData || Boolean(history?.hasErrors)
  const periodTitle = byMonth ? `${year}年` : `${year}年${Number(month.slice(5, 7))}月`
  const status = loading
    ? '正在加载历史行情…'
    : stocks.length === 0
      ? `${byMonth ? '本年' : '本月'}没有可计算的持仓记录。`
      : ''
  const columns: AppTableColumn<CalendarWeek>[] = WEEKDAYS.map((weekday, index) => ({
    key: weekday,
    title: `周${weekday}`,
    width: 94,
    render: ({ days }) => {
      const date = days[index]
      if (!date) return null
      const profit = profits.get(date)
      const profitText = typeof profit === 'number' ? formatProfit(profit) : undefined
      return (
        <div className="profit-calendar-day" aria-current={date === today ? 'date' : undefined}>
          <time dateTime={date}>{Number(date.slice(8))}</time>
          {typeof profit === 'number' ? (
            <strong className={profitClass(profit)} title={profitText}>
              {profitText}
            </strong>
          ) : profit === null ? (
            <small>数据不足</small>
          ) : null}
        </div>
      )
    }
  }))
  const changeMonth = (next: string) => {
    setMonth(next)
    setAttempt(0)
    setPickerOpen(false)
  }
  const changeView = (next: CalendarView) => {
    if (next === view) return
    setView(next)
    setPickerOpen(false)
    setAttempt(0)
  }

  return createPortal(
    <div
      className="profit-calendar-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="profit-calendar-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profit-calendar-title"
      >
        <header className="profit-calendar-header">
          <CalendarDays size={21} aria-hidden="true" />
          <h2 id="profit-calendar-title">持仓收益日历</h2>
          <div className="profit-calendar-views" role="group" aria-label="收益显示方式">
            <AppButton variant="plain" aria-pressed={!byMonth} onClick={() => changeView('day')}>
              按日
            </AppButton>
            <AppButton variant="plain" aria-pressed={byMonth} onClick={() => changeView('month')}>
              按月
            </AppButton>
          </div>
          <AppButton variant="icon" ref={closeButton} aria-label="关闭收益日历" onClick={onClose}>
            <X size={18} />
          </AppButton>
        </header>
        <div className="profit-calendar-body">
          <div className="profit-calendar-toolbar">
            <div className="profit-calendar-month">
              <AppButton
                variant="icon"
                aria-label={byMonth ? '上一年' : '上个月'}
                disabled={periodStart <= FIRST_MONTH}
                onClick={() => changeMonth(moveMonth(periodStart, -monthCount))}
              >
                <ChevronLeft size={17} />
              </AppButton>
              <div className="profit-calendar-month-anchor" ref={monthPickerAnchor}>
                <AppButton
                  variant="plain"
                  ref={monthPickerButton}
                  className="profit-calendar-month-trigger"
                  aria-label={`${byMonth ? '选择年份' : '选择年月'}，当前${periodTitle}`}
                  aria-haspopup="dialog"
                  aria-expanded={pickerOpen}
                  onClick={() => setPickerOpen((open) => !open)}
                >
                  {periodTitle} <ChevronDown size={14} aria-hidden="true" />
                </AppButton>
                {pickerOpen ? (
                  <PeriodPicker
                    month={month}
                    currentMonth={currentMonth}
                    byMonth={byMonth}
                    onSelect={(next) => {
                      changeMonth(next)
                      monthPickerButton.current?.focus()
                    }}
                  />
                ) : null}
              </div>
              <AppButton
                variant="icon"
                aria-label={byMonth ? '下一年' : '下个月'}
                disabled={periodStart >= latestPeriod}
                onClick={() => changeMonth(moveMonth(periodStart, monthCount))}
              >
                <ChevronRight size={17} />
              </AppButton>
              {periodStart !== latestPeriod ? (
                <AppButton onClick={() => changeMonth(currentMonth)}>
                  {byMonth ? '回到今年' : '回到本月'}
                </AppButton>
              ) : null}
            </div>
            <AppButton
              className="profit-calendar-retry"
              disabled={!canRetry}
              onClick={() => setAttempt((value) => value + 1)}
            >
              <RefreshCw size={14} aria-hidden="true" /> 重试行情
            </AppButton>
            <div className="profit-calendar-total" aria-live="polite">
              <span>{byMonth ? '当年累计收益' : '当月累计收益'}</span>
              <strong className={total.amount === null ? '' : profitClass(total.amount)}>
                {total.amount === null
                  ? total.hasMissingData
                    ? '数据不足'
                    : '—'
                  : formatProfit(total.amount)}
              </strong>
              {total.hasMissingData && total.amount !== null ? (
                <small title="仅累计已计算出收益的日期">部分</small>
              ) : null}
            </div>
          </div>
          <div aria-busy={loading}>
            {byMonth ? (
              <div
                className="profit-calendar-year-grid"
                role="group"
                aria-label={`${periodTitle}每月持仓收益`}
              >
                {MONTHS.map((value) => {
                  const date = `${year}-${value}-01`
                  const summary = months.get(date.slice(0, 7))
                  const amount = summary?.amount ?? null
                  return (
                    <AppButton
                      key={value}
                      variant="plain"
                      className="profit-calendar-month-cell"
                      aria-current={date === currentMonth ? 'date' : undefined}
                      disabled={date > currentMonth}
                      onClick={() => {
                        changeMonth(date)
                        setView('day')
                        monthPickerButton.current?.focus()
                      }}
                    >
                      <span>{Number(value)}月</span>
                      <strong className={amount === null ? '' : profitClass(amount)}>
                        {amount === null
                          ? summary?.hasMissingData
                            ? '数据不足'
                            : '—'
                          : formatProfit(amount)}
                      </strong>
                      {summary?.hasMissingData && amount !== null ? (
                        <small title="仅累计已计算出收益的日期">部分</small>
                      ) : null}
                    </AppButton>
                  )
                })}
              </div>
            ) : (
              <AppTable
                label={`${periodTitle}每日持仓收益`}
                className="profit-calendar-table"
                rows={monthWeeks(month, dates)}
                columns={columns}
                rowKey={(week) => week.key}
              />
            )}
          </div>
          <p className="profit-calendar-note">
            按交易地日期统计，计入账本中的成交、分红和费用。港美股按当前汇率折算为人民币。
          </p>
          <p className="profit-calendar-note profit-calendar-status" role="status">
            {status}
          </p>
        </div>
      </section>
    </div>,
    document.body
  )
}
