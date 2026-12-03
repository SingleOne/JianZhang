import { convertToCny } from '../shared/exchange-rates'
import { isAfterMarketClose, isMarketTradingDate, marketDateKey } from '../shared/market-hours'
import { listStockAccountBooks } from '../shared/stock-accounts'
import { currencyForMarket, marketFromQuoteId } from '../shared/stock-market'
import type {
  ExchangeRateSettings,
  KlineBar,
  PortfolioLedgerEntry,
  StockCurrency,
  StockMarket,
  StockPosition,
  StockQuote,
  StockTradingBooks,
  TradingCalendarSettings,
  WatchStock
} from '../shared/types'
import { activePortfolioLedgerEntries } from './portfolio-ledger'
import { roundMoney, totalRecordedTradeFees } from './t-trading'

interface ProfitEvent {
  date: string
  cash: number | null
  quantityChange?: number
  quantityAfter?: number
  kind?: 'initialBalance' | 'calibration' | 'shareAdjustment'
}

interface AccountDay {
  opening: number
  closing: number
  calibrated: number
  cash: number | null
  shareAdjustment: boolean
}

interface StockProfitDays {
  quoteId: string
  market: StockMarket
  currency: StockCurrency
  days: Map<string, AccountDay[]>
}

function ledgerEvent(
  entry: PortfolioLedgerEntry,
  currency: StockCurrency,
  rates: ExchangeRateSettings
): ProfitEvent {
  const date = entry.marketDate || entry.occurredAt.slice(0, 10)
  const cash = (amount: number, fallbackCurrency = currency) =>
    amount === 0 ? 0 : convertToCny(amount, entry.currency ?? fallbackCurrency, rates)
  switch (entry.kind) {
    case 'trade': {
      const { record } = entry
      const quantityChange = record.side === 'buy' ? record.quantity : -record.quantity
      return {
        date,
        quantityChange,
        cash: cash(-quantityChange * record.price - totalRecordedTradeFees(record), record.currency)
      }
    }
    case 'rightsSubscription':
      return {
        date,
        quantityChange: entry.quantity,
        cash: cash(-(entry.cost ?? entry.quantity * entry.price) - entry.fees)
      }
    case 'cashDividend':
    case 'cashAdjustment':
      return { date, cash: cash(entry.amount) }
    case 'withholdingTax':
    case 'corporateActionFee':
      return { date, cash: cash(-entry.amount) }
    case 'positionAdjustment':
      return { date, quantityAfter: entry.quantityAfter, cash: 0, kind: 'calibration' }
    case 'shareAdjustment':
      return { date, quantityAfter: entry.quantityAfter, cash: 0, kind: 'shareAdjustment' }
    case 'securityConversion':
      return { date, quantityAfter: entry.quantityAfter, cash: null }
    case 'reversal':
      return { date, cash: 0 }
  }
}

function accountEvents(
  entries: readonly PortfolioLedgerEntry[],
  position: StockPosition | undefined,
  currency: StockCurrency,
  rates: ExchangeRateSettings,
  today: string
) {
  const events = entries.map((entry) => ledgerEvent(entry, currency, rates))
  if (
    position &&
    !events.some((event) => event.quantityChange || event.quantityAfter !== undefined)
  ) {
    events.unshift({
      date: position.openedOn ?? today,
      quantityChange: position.quantity,
      cash: position.openedOn
        ? convertToCny(-position.quantity * position.cost, currency, rates)
        : 0,
      kind: position.openedOn ? undefined : 'initialBalance'
    })
  }
  return events.sort((left, right) => left.date.localeCompare(right.date))
}

function addAccountDays(
  days: Map<string, AccountDay[]>,
  events: readonly ProfitEvent[],
  dates: readonly string[],
  isTradingDate: (date: string) => boolean
) {
  let quantity = 0
  let index = 0
  for (const date of dates) {
    let opening = quantity
    let calibrated = 0
    let cash: number | null = 0
    let shareAdjustment = false
    let hasEvent = false
    for (let event = events[index]; event && event.date <= date; event = events[index]) {
      const previous = quantity
      const next = event.quantityAfter ?? previous + (event.quantityChange ?? 0)
      quantity = Math.abs(next) < 0.000_000_1 ? 0 : next
      index += 1
      if (event.date < date) {
        opening = quantity
        continue
      }
      if (event.kind === 'initialBalance') opening = quantity
      if (event.kind === 'calibration') calibrated += quantity - previous
      if (event.kind === 'shareAdjustment') shareAdjustment = true
      cash = cash === null || event.cash === null ? null : cash + event.cash
      hasEvent = true
    }
    if (!hasEvent && (!(opening > 0) || !isTradingDate(date))) continue
    const day = { opening, closing: quantity, calibrated, cash, shareAdjustment }
    const contributions = days.get(date)
    if (contributions) contributions.push(day)
    else days.set(date, [day])
  }
}

export function preparePortfolioProfitDays(
  watchlist: readonly WatchStock[],
  tradingBooks: StockTradingBooks,
  dates: readonly string[],
  marketDates: Record<StockMarket, string>,
  calendars: TradingCalendarSettings,
  rates: ExchangeRateSettings
): StockProfitDays[] {
  const stocks = new Map(watchlist.map((stock) => [stock.quoteId, stock]))
  const quoteIds = new Set([...stocks.keys(), ...Object.keys(tradingBooks)])
  const marketDays = new Map(
    (['CN', 'HK', 'US'] as const).map((market) => {
      const today = marketDates[market]
      const datesToToday = dates.filter((date) => date <= today)
      const tradingDates = new Set(
        datesToToday.filter((date) => isMarketTradingDate(market, date, calendars.markets[market]))
      )
      return [market, { today, datesToToday, tradingDates }] as const
    })
  )

  const result: StockProfitDays[] = []
  for (const quoteId of quoteIds) {
    const stock = stocks.get(quoteId)
    const accounts = listStockAccountBooks(tradingBooks[quoteId])
    const market = stock?.market ?? accounts[0]?.market ?? marketFromQuoteId(quoteId)
    const currency = stock?.currency ?? accounts[0]?.currency ?? currencyForMarket(market)
    const { today, datesToToday, tradingDates } = marketDays.get(market)!
    const days = new Map<string, AccountDay[]>()
    if (accounts.length) {
      for (const account of accounts) {
        addAccountDays(
          days,
          accountEvents(
            activePortfolioLedgerEntries(account),
            account.position,
            currency,
            rates,
            today
          ),
          datesToToday,
          (date) => tradingDates.has(date)
        )
      }
    } else if (stock?.position) {
      addAccountDays(
        days,
        accountEvents([], stock.position, currency, rates, today),
        datesToToday,
        (date) => tradingDates.has(date)
      )
    }
    if (days.size) result.push({ quoteId, market, currency, days })
  }
  return result
}

export function calculatePortfolioDailyProfits(
  stocks: readonly StockProfitDays[],
  barsById: ReadonlyMap<string, readonly KlineBar[]>,
  quotesById: ReadonlyMap<string, StockQuote>,
  now: Date,
  calendars: TradingCalendarSettings,
  rates: ExchangeRateSettings
): Map<string, number | null> {
  const totals = new Map<string, number | null>()
  for (const { quoteId, market, currency, days } of stocks) {
    const bars = barsById.get(quoteId) ?? []
    const quote = quotesById.get(quoteId)
    const quoteTime = quote?.dataAt ?? (quote?.source === 'demo' ? quote.updatedAt : undefined)
    const quoteDate = quoteTime ? marketDateKey(new Date(quoteTime), market) : null
    const calendar = calendars.markets[market]
    const liveDate = isAfterMarketClose(market, now, calendar) ? null : marketDateKey(now, market)
    let barIndex = 0
    let priorClose: number | null = null
    for (const [date, accounts] of [...days].sort(([left], [right]) => left.localeCompare(right))) {
      while (barIndex < bars.length && bars[barIndex].time.slice(0, 10) < date) {
        priorClose = bars[barIndex].close
        barIndex += 1
      }
      const bar = bars[barIndex]?.time.slice(0, 10) === date ? bars[barIndex] : undefined
      const isTrading = Boolean(bar) || isMarketTradingDate(market, date, calendar)
      const datedQuote = date === quoteDate ? quote : undefined
      const livePrice = datedQuote?.latest ?? null
      const close = !isTrading
        ? priorClose
        : date === liveDate
          ? (livePrice ?? bar?.close ?? null)
          : (bar?.close ?? livePrice)
      let dailyTotal = totals.get(date)
      for (const { opening, closing, calibrated, cash, shareAdjustment } of accounts) {
        const previous =
          priorClose ?? (shareAdjustment ? null : (datedQuote?.previousClose ?? null))
        // Value manual quantity corrections at the closing price to isolate market P&L.
        const closingShares = closing - calibrated
        const needsOpeningPrice = opening !== 0 && previous === null
        const needsClosingPrice = closingShares !== 0 && close === null
        let priceProfit: number | null = null
        if (opening >= 0 && closing >= 0) {
          if (!isTrading && opening === closingShares) priceProfit = 0
          else if (!needsOpeningPrice && !needsClosingPrice) {
            priceProfit = closingShares * (close ?? 0) - opening * (previous ?? 0)
          }
        }
        const cnyProfit = priceProfit === 0 ? 0 : convertToCny(priceProfit, currency, rates)
        dailyTotal =
          dailyTotal === null || cnyProfit === null || cash === null
            ? null
            : (dailyTotal ?? 0) + cnyProfit + cash
      }
      totals.set(date, dailyTotal ?? null)
    }
  }
  for (const [date, total] of totals) {
    if (total !== null) totals.set(date, roundMoney(total))
  }
  return totals
}

interface ProfitSummary {
  amount: number | null
  hasMissingData: boolean
}

function addDay(summary: ProfitSummary, amount: number | null) {
  if (amount === null) summary.hasMissingData = true
  else summary.amount = (summary.amount ?? 0) + amount
}

export function summarizePortfolioProfits(dailyProfits: ReadonlyMap<string, number | null>) {
  const total: ProfitSummary = { amount: null, hasMissingData: false }
  const months = new Map<string, ProfitSummary>()
  for (const [date, amount] of dailyProfits) {
    const month = date.slice(0, 7)
    let summary = months.get(month)
    if (!summary) {
      summary = { amount: null, hasMissingData: false }
      months.set(month, summary)
    }
    addDay(total, amount)
    addDay(summary, amount)
  }
  for (const summary of [total, ...months.values()]) {
    if (summary.amount !== null) summary.amount = roundMoney(summary.amount)
  }
  return { total, months }
}
