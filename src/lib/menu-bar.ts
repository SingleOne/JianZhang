import type { AppState, StockQuote } from '../shared/types'
import { marketFromQuoteId } from '../shared/stock-market'
import { formatMoneyProfit, formatPercent, formatPrice } from './format'
import { STOCK_QUOTE_DATA_STATE_LABELS, stockQuoteDataState } from './quote-state'
import { getTriggeredStockAlertDirection } from './stock-alerts'
import { getTrayProfitSummary, getTraySummaryStocks } from './tray-summary'

function colored(value: string, direction: number | null | undefined): string {
  if (!direction) return value
  return `\u001b[${direction > 0 ? 31 : 32}m${value}\u001b[0m`
}

export function getMenuBarQuoteStatus(
  state: { settings: Pick<AppState['settings'], 'tradingCalendar'> },
  quote: StockQuote | undefined,
  now = new Date()
) {
  return stockQuoteDataState(
    quote,
    now,
    quote
      ? state.settings.tradingCalendar.markets[quote.market ?? marketFromQuoteId(quote.quoteId)]
      : undefined
  )
}

function hasMenuBarAlert(stocks: ReturnType<typeof getTraySummaryStocks>) {
  return stocks.some(
    (item) =>
      getTriggeredStockAlertDirection(item.stock.alertRules) ||
      item.alertBadges.length > 0 ||
      item.floatingAlerts.length > 0
  )
}

export function isMenuBarProfitIncomplete(stocks: ReturnType<typeof getTraySummaryStocks>) {
  return stocks.some(
    (item) =>
      (item.stock.position ||
        item.positionMetrics.todayProfit !== null ||
        item.positionMetrics.holdingCostBasis !== null) &&
      item.positionMetrics.cnyTodayProfit === null
  )
}

export function getMenuBarProfitLabel(stocks: ReturnType<typeof getTraySummaryStocks>) {
  return hasMenuBarAlert(stocks) ? '! 今日' : '今日'
}

export function getMenuBarPresentation(
  state: AppState,
  quotes: readonly StockQuote[],
  rotationIndex: number,
  now = new Date()
) {
  const stocks = getTraySummaryStocks(state, quotes)
  const { settings } = state
  if (!settings.showTaskbarTicker || stocks.length === 0) {
    return {
      title: '',
      tooltip: '见涨 · 点击查看行情，右键打开菜单',
      quoteId: null,
      stockTitles: []
    }
  }
  const fixedIndex = Math.max(
    0,
    stocks.findIndex(({ stock }) => stock.quoteId === settings.menuBarQuoteId)
  )
  const selected = stocks[(fixedIndex + rotationIndex) % stocks.length]
  const tooltip = stocks
    .map((item) => {
      const dataState = getMenuBarQuoteStatus(state, item.quote, now)
      return `${item.stock.name} ${formatPrice(item.quote?.latest)} ${formatPercent(item.quote?.changePercent)} · ${STOCK_QUOTE_DATA_STATE_LABELS[dataState]}`
    })
    .join('\n')
  if (settings.menuBarDisplayMode === 'icon') {
    return { title: hasMenuBarAlert(stocks) ? '!' : '', tooltip, quoteId: null, stockTitles: [] }
  }
  if (settings.menuBarDisplayMode === 'profit') {
    const label = getMenuBarProfitLabel(stocks)
    const { total } = getTrayProfitSummary(stocks, 'today')
    const amount = formatMoneyProfit(total, 'CNY')
    const incomplete = isMenuBarProfitIncomplete(stocks)
    return {
      title: `${label} ${colored(amount, total)}`,
      tooltip: `所选股票今日收益合计（人民币）${incomplete ? ' · 不完整' : ''}\n${tooltip}`,
      quoteId: null,
      stockTitles: []
    }
  }
  const alertPrefix = hasMenuBarAlert(stocks) ? '! ' : ''
  const stockTitles = stocks.map(({ stock, quote }) => {
    const name = Array.from(
      stock.name.replaceAll('\u001b', '').replaceAll('\r', '').replaceAll('\n', '')
    )
      .slice(0, 6)
      .join('')
    return {
      quoteId: stock.quoteId,
      label: `${alertPrefix}${name}`,
      values: `${colored(formatPrice(quote?.latest), quote?.changePercent)} ${colored(formatPercent(quote?.changePercent), quote?.changePercent)}`
    }
  })
  const title = stockTitles[(fixedIndex + rotationIndex) % stocks.length]
  return {
    title: `${title.label} ${title.values}`,
    tooltip,
    quoteId: selected.stock.quoteId,
    stockTitles
  }
}

export type MenuBarPresentation = ReturnType<typeof getMenuBarPresentation>
