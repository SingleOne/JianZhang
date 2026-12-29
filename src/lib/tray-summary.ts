import type { AppState, StockQuote } from '../shared/types'
import { marketFromQuoteId } from '../shared/stock-market'
import { calculatePositionMetrics } from './portfolio'
import { calculateCurrentPositionProfitOverride } from './portfolio-performance'
import { stockTOverview } from './stock-accounts'
import { getTaskbarVisibleStocks } from './taskbar-visibility'

export function getTraySummaryStocks(
  state: Pick<
    AppState,
    | 'watchlist'
    | 'stockTradingBooks'
    | 'securitiesAccounts'
    | 'feeSchemes'
    | 'portfolioPerformanceAdjustments'
    | 'portfolioPerformanceCache'
  > & {
    settings: Pick<
      AppState['settings'],
      'exchangeRates' | 'tTradingFees' | 'marketTradeFees' | 'lastUsedAccountIdByMarket'
    >
  },
  quotes: readonly StockQuote[]
) {
  const quoteMap = new Map(quotes.map((quote) => [quote.quoteId, quote]))
  return getTaskbarVisibleStocks(state.watchlist).map((stock) => {
    const quote = quoteMap.get(stock.quoteId)
    const account = state.stockTradingBooks[stock.quoteId]
    const overview = stockTOverview(account, quote?.latest, {
      market: stock.market ?? marketFromQuoteId(stock.quoteId),
      instrumentType: stock.instrumentType,
      feeState: {
        securitiesAccounts: state.securitiesAccounts,
        feeSchemes: state.feeSchemes,
        settings: state.settings
      }
    })
    const profitOverride = calculateCurrentPositionProfitOverride(
      stock,
      quote,
      account,
      state.settings.exchangeRates,
      state.portfolioPerformanceAdjustments?.[stock.quoteId] ?? 0
    )
    return {
      stock,
      quote,
      cumulativeProfit: state.portfolioPerformanceCache?.cumulativeProfitByQuoteId[stock.quoteId],
      positionMetrics: calculatePositionMetrics(
        stock.position,
        quote,
        account,
        state.settings.exchangeRates,
        profitOverride
      ),
      tSummaries: overview.summaries,
      alertBadges: overview.badges,
      floatingAlerts: overview.floatingAlerts
    }
  })
}

export function getTrayProfitSummary(
  stocks: ReturnType<typeof getTraySummaryStocks>,
  period: 'today' | 'holding'
) {
  let total: number | null = null
  let costBasis = 0

  for (const { stock, positionMetrics: metrics } of stocks) {
    if (period === 'holding' && !stock.position) continue
    const profit = period === 'today' ? metrics.cnyTodayProfit : metrics.cnyTotalProfit
    const cost = period === 'today' ? metrics.cnyTodayCostBasis : metrics.cnyHoldingCostBasis
    if (profit === null || cost === null) continue
    total = (total ?? 0) + profit
    costBasis += cost
  }

  return { total, percent: total !== null && costBasis > 0 ? (total / costBasis) * 100 : null }
}
