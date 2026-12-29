import { useId, useMemo, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useKlineResource } from '../lib/data-center/detail-hooks'
import {
  formatCurrency,
  formatMoneyProfit,
  formatPercent,
  formatSigned,
  formatUpdateTime
} from '../lib/format'
import type { getMenuBarQuoteStatus } from '../lib/menu-bar'
import { STOCK_QUOTE_DATA_STATE_LABELS } from '../lib/quote-state'
import { getTriggeredStockAlertDirection } from '../lib/stock-alerts'
import type { getTraySummaryStocks } from '../lib/tray-summary'
import { marketDateKey } from '../shared/market-hours'
import { marketFromQuoteId } from '../shared/stock-market'
import type { StockQuote } from '../shared/types'
import { AnimatedNumber } from './AnimatedNumber'
import { AppButton } from './AppButton'
import { MenuBarAlertBell } from './MenuBarAlertBell'
import { SparklineFill } from './SparklineFill'
import { TAlertBadges } from './TAlertBadges'
import { TFloatingProfitAlertBadge } from './TFloatingProfitAlertBadge'

function valueClass(value: number | null | undefined): string {
  return value ? (value > 0 ? 'is-up' : 'is-down') : 'is-flat'
}

function MenuBarIntradayLine({
  quoteId,
  quote,
  visible
}: {
  quoteId: string
  quote: StockQuote | undefined
  visible: boolean
}) {
  const { data } = useKlineResource(quoteId, 'intraday', undefined, visible)
  const points = useMemo(() => {
    if (!data) return ''
    const prices = data.bars.map((bar) => bar.close).filter(Number.isFinite)
    if (prices.length < 2) return ''
    const high = Math.max(...prices)
    const range = high - Math.min(...prices)
    return prices
      .map((price, index) => {
        const x = 1 + (index / (prices.length - 1)) * 70
        const y = range ? 2 + ((high - price) / range) * 16 : 10
        return `${x.toFixed(2)},${y.toFixed(2)}`
      })
      .join(' ')
  }, [data])
  const quoteTime = Date.parse(quote?.dataAt ?? '')
  const matchesQuote =
    !Number.isFinite(quoteTime) ||
    data?.tradingDate === marketDateKey(new Date(quoteTime), marketFromQuoteId(quoteId))
  if (!data || !points || !matchesQuote) {
    return (
      <span className="menu-bar-intraday is-flat" aria-label="暂无当日分时数据">
        --
      </span>
    )
  }
  return (
    <svg
      className={`menu-bar-intraday ${valueClass(quote?.change)}`}
      role="img"
      aria-label={`${data.tradingDate} 分时走势`}
      viewBox="0 0 72 20"
      preserveAspectRatio="none"
    >
      <SparklineFill d={`M ${points} L 71 20 L 1 20 Z`} />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

interface MenuBarStockRowProps {
  summary: ReturnType<typeof getTraySummaryStocks>[number]
  status: ReturnType<typeof getMenuBarQuoteStatus>
  panelVisible: boolean
  expanded: boolean
  onToggle: () => void
  children?: ReactNode
}

export function MenuBarStockRow({
  summary,
  status,
  panelVisible,
  expanded,
  onToggle,
  children
}: MenuBarStockRowProps) {
  const { stock, quote, cumulativeProfit, positionMetrics, alertBadges, floatingAlerts } = summary
  const priceAlert = getTriggeredStockAlertDirection(stock.alertRules)
  const statusHint = status === 'live' ? '' : ` · ${STOCK_QUOTE_DATA_STATE_LABELS[status]}`

  const triggerId = useId()
  const detailsId = useId()

  return (
    <section
      className={`tray-summary-item menu-bar-stock-row${expanded ? ' is-expanded' : ''}`}
      aria-label={stock.name}
      data-menu-bar-row={stock.quoteId}
    >
      <AppButton
        id={triggerId}
        variant="plain"
        className="menu-bar-stock-toggle"
        aria-expanded={expanded}
        aria-controls={detailsId}
        title={`${expanded ? '收起' : '展开'}${stock.name}详细行情${statusHint}`}
        onClick={onToggle}
      >
        <span className="menu-bar-quote-row">
          <span className="menu-bar-stock-identity">
            <span className="menu-bar-stock-heading">
              <span className="menu-bar-stock-label">
                <strong className="menu-bar-stock-name" data-menu-bar-value="stockName">
                  {stock.name}
                </strong>
                <span className="menu-bar-stock-code">{stock.code}</span>
                {priceAlert ? <MenuBarAlertBell direction={priceAlert} /> : null}
              </span>
              {alertBadges.length > 0 || floatingAlerts.length > 0 ? (
                <span className="menu-bar-alerts">
                  <TAlertBadges badges={alertBadges} compact />
                  {floatingAlerts.map((item) => (
                    <TFloatingProfitAlertBadge
                      key={item.account.accountId}
                      accountName={item.account.accountName}
                      batch={item.batch}
                      floatingProfit={item.metrics.floatingProfit}
                      currency={positionMetrics.currency}
                      compact
                    />
                  ))}
                </span>
              ) : null}
            </span>
            {expanded ? null : (
              <MenuBarIntradayLine quoteId={stock.quoteId} quote={quote} visible={panelVisible} />
            )}
            {expanded ? (
              <>
                <span className="menu-bar-stock-market">{stock.marketLabel}</span>
                <span className="menu-bar-stock-time">
                  {formatUpdateTime(quote?.dataAt ?? quote?.updatedAt)}
                </span>
                <span className="menu-bar-cumulative-profit" title="已清仓收益（人民币）">
                  <span className="menu-bar-cumulative-label">已清仓收益</span>
                  <b className={valueClass(cumulativeProfit)}>
                    <AnimatedNumber
                      value={cumulativeProfit}
                      formattedValue={formatMoneyProfit(cumulativeProfit, 'CNY')}
                    />
                  </b>
                </span>
              </>
            ) : null}
          </span>
          {expanded ? null : (
            <span className="menu-bar-quote-values">
              <b className={valueClass(quote?.change)}>
                <span className="menu-bar-animated-value" data-menu-bar-value="price">
                  <AnimatedNumber value={quote?.latest} formatValue={formatCurrency} />
                </span>
              </b>
              <span className={valueClass(quote?.change)}>
                <span className="menu-bar-animated-value" data-menu-bar-value="change">
                  <AnimatedNumber value={quote?.change} formatValue={formatSigned} />
                </span>
              </span>
              <b className={valueClass(quote?.changePercent)}>
                <span className="menu-bar-animated-value" data-menu-bar-value="changePercent">
                  {formatPercent(quote?.changePercent)}
                </span>
              </b>
              <span
                className={`menu-bar-today-profit ${valueClass(positionMetrics.todayProfit)}`}
                title="今日涨跌额"
              >
                <span className="menu-bar-animated-value" data-menu-bar-value="todayProfit">
                  <AnimatedNumber
                    value={positionMetrics.todayProfit}
                    formattedValue={formatMoneyProfit(
                      positionMetrics.todayProfit,
                      positionMetrics.currency
                    )}
                  />
                </span>
              </span>
            </span>
          )}
          <ChevronRight className="menu-bar-expand-icon" size={14} aria-hidden="true" />
        </span>
      </AppButton>
      <div
        id={detailsId}
        className="menu-bar-stock-details"
        role="region"
        aria-labelledby={triggerId}
        hidden={!expanded}
      >
        {expanded ? children : null}
      </div>
    </section>
  )
}
