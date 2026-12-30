import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { dataCenter, getInitialBootstrap, stockApi } from '../lib/api'
import {
  formatCost,
  formatMoney,
  formatMoneyProfit,
  formatPercent,
  formatPrice,
  formatSigned,
  formatShares
} from '../lib/format'
import { getTrayProfitSummary, getTraySummaryStocks } from '../lib/tray-summary'
import { getMenuBarQuoteStatus, isMenuBarProfitIncomplete } from '../lib/menu-bar'
import { applyAppThemePreference } from '../lib/theme'
import { observeContentHeight } from '../lib/observe-content-height'
import { createMenuBarDisclosureAnimator } from '../lib/menu-bar-disclosure-animation'
import { useAuxiliaryState, useAuxiliaryQuotes } from '../lib/data-center/hooks'
import { evaluateStopLoss } from '../shared/stop-loss'
import { marketFromQuoteId } from '../shared/stock-market'
import { AnimatedNumber } from './AnimatedNumber'
import { AppButton } from './AppButton'
import { MenuBarStockRow } from './MenuBarStockRow'
import { StockQuoteDetails } from './TaskbarStockTooltip'

function valueClass(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return 'is-flat'
  return value > 0 ? 'is-up' : 'is-down'
}

function anchorTaskbarProfitPanel(panel: HTMLElement) {
  let active = true
  const unsubscribe = stockApi.onTaskbarLayout(({ taskbarEdge }) => {
    panel.dataset.taskbarEdge = taskbarEdge
  })
  void stockApi.getTaskbarLayout().then(({ taskbarEdge }) => {
    if (!active) return
    panel.dataset.taskbarEdge ??= taskbarEdge
    stockApi.notifyInitialRender()
  })
  return () => {
    active = false
    unsubscribe()
  }
}

export function TrayHoverSummary({ interactive = false }: { interactive?: boolean }) {
  const taskbarProfitPanel = interactive && stockApi.platform === 'windows'
  const state = useAuxiliaryState()
  const quotes = useAuxiliaryQuotes()
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [expandedQuoteId, setExpandedQuoteId] = useState<string | null>(null)
  const [panelVisible, setPanelVisible] = useState(false)
  const [, setStatusTick] = useState(0)
  const panelRef = useRef<HTMLElement>(null)
  const disclosureAnimator = useRef<ReturnType<typeof createMenuBarDisclosureAnimator> | null>(null)

  useEffect(() => {
    applyAppThemePreference(state.settings.theme)
  }, [state.settings.theme])

  useEffect(() => {
    if (!interactive) return
    setExpandedQuoteId((current) =>
      state.watchlist.some((stock) => stock.quoteId === current && stock.showInTaskbar)
        ? current
        : null
    )
  }, [interactive, state.watchlist])

  useEffect(() => {
    let active = true
    void getInitialBootstrap()
      .then(() => {
        if (!active) return
        setLoading(false)
      })
      .catch(() => {
        if (active) {
          setLoading(false)
          setError('行情读取失败，请重新刷新')
        }
      })

    return () => {
      active = false
    }
  }, [])

  useLayoutEffect(() => {
    if (!interactive || !panelRef.current) return
    const animator = createMenuBarDisclosureAnimator(panelRef.current, {
      moveNumbersOnly: taskbarProfitPanel
    })
    disclosureAnimator.current = animator
    const stopObserving = taskbarProfitPanel
      ? anchorTaskbarProfitPanel(panelRef.current)
      : observeContentHeight(panelRef.current, (height) => {
          void stockApi.resizeMenuBarPanel(height)
        })
    return () => {
      stopObserving()
      animator.cancel()
      disclosureAnimator.current = null
    }
  }, [interactive, taskbarProfitPanel])

  useLayoutEffect(() => {
    if (!taskbarProfitPanel || !expandedQuoteId) return
    const row = panelRef.current?.querySelector<HTMLElement>('.menu-bar-stock-row.is-expanded')
    const list = row?.parentElement
    if (!row || !list) return

    // Alerts can arrive after expansion. Reveal the new content without following
    // a row the user has already scrolled away from.
    const observer = new ResizeObserver(() => {
      if (list.scrollHeight <= list.clientHeight) return
      const viewport = list.getBoundingClientRect()
      const bounds = row.getBoundingClientRect()
      if (
        bounds.top >= viewport.top &&
        bounds.top < viewport.bottom &&
        bounds.bottom > viewport.bottom
      ) {
        list.scrollTop += Math.min(bounds.bottom - viewport.bottom, bounds.top - viewport.top)
      }
    })
    observer.observe(row)
    return () => observer.disconnect()
  }, [taskbarProfitPanel, expandedQuoteId])

  useEffect(() => {
    if (!interactive) return
    const syncVisibility = () => {
      setPanelVisible(!document.hidden)
      if (document.hidden) {
        disclosureAnimator.current?.cancel()
        setExpandedQuoteId(null)
      }
    }
    syncVisibility()
    document.addEventListener('visibilitychange', syncVisibility)
    const timer = window.setInterval(() => setStatusTick((tick) => tick + 1), 30_000)
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility)
      window.clearInterval(timer)
    }
  }, [interactive])

  const selectedStocks = useMemo(() => getTraySummaryStocks(state, quotes), [state, quotes])
  const { total: todayProfitTotal, percent: todayProfitPercent } = getTrayProfitSummary(
    selectedStocks,
    'today'
  )

  const toggleStock = (quoteId: string) => {
    const update = () =>
      flushSync(() => {
        setExpandedQuoteId((current) => (current === quoteId ? null : quoteId))
      })
    if (disclosureAnimator.current) disclosureAnimator.current.transition(update)
    else update()
  }

  const refresh = async () => {
    setRefreshing(true)
    setError('')
    try {
      await stockApi.getBootstrap()
      await stockApi.refreshQuotes()
      const charts = await Promise.allSettled(
        selectedStocks.map(({ stock }) =>
          dataCenter.details.kline(stock.quoteId, 'intraday').request(true)
        )
      )
      if (charts.some((result) => result.status === 'rejected')) setError('分时图未全部刷新成功')
    } catch {
      setError('刷新失败，当前显示上次行情')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <aside
      ref={panelRef}
      data-taskbar-profit={taskbarProfitPanel || undefined}
      className={`tray-summary-panel${interactive ? ' is-interactive' : ''}`}
      onMouseEnter={taskbarProfitPanel ? () => stockApi.setTaskbarProfitHovered(true) : undefined}
      onMouseLeave={taskbarProfitPanel ? () => stockApi.setTaskbarProfitHovered(false) : undefined}
    >
      <header>
        <span>{interactive ? '行情概览' : '今日收益与 T 仓概览'}</span>
        <span
          className="tray-summary-total"
          title={interactive ? '所选股票今日收益合计（人民币）' : undefined}
        >
          {interactive ? '今日合计' : '今日收益合计'}
          {taskbarProfitPanel && isMenuBarProfitIncomplete(selectedStocks) && '（不完整）'}
          <b className={valueClass(todayProfitTotal)}>
            <AnimatedNumber
              value={todayProfitTotal}
              formattedValue={formatMoneyProfit(todayProfitTotal, 'CNY')}
            />
          </b>
          {interactive ? null : (
            <AnimatedNumber
              className={valueClass(todayProfitPercent)}
              value={todayProfitPercent}
              formatValue={formatPercent}
            />
          )}
        </span>
      </header>
      {interactive && !state.settings.showTaskbarTicker ? (
        <p className="menu-bar-hint">菜单栏文字行情已关闭，仍可在此查看所选股票。</p>
      ) : null}
      {interactive && (loading || selectedStocks.length === 0) ? (
        <p className="menu-bar-empty">
          {loading ? '正在读取行情…' : '在自选列表的操作列中，选择要在菜单栏展示的股票。'}
        </p>
      ) : null}
      <div className="tray-summary-list">
        {selectedStocks.map((summary) => {
          const { stock, quote, positionMetrics, tSummaries } = summary
          if (interactive) {
            const expanded = expandedQuoteId === stock.quoteId
            return (
              <MenuBarStockRow
                key={stock.quoteId}
                summary={summary}
                status={getMenuBarQuoteStatus(state, quote)}
                panelVisible={panelVisible}
                expanded={expanded}
                onToggle={() => toggleStock(stock.quoteId)}
              >
                {expanded ? (
                  <StockQuoteDetails key={stock.quoteId} quoteId={stock.quoteId} embedded />
                ) : null}
              </MenuBarStockRow>
            )
          }
          const quantity = stock.position?.quantity ?? 0
          const hasPosition = quantity > 0
          const stopLoss = evaluateStopLoss(
            stock,
            quote,
            new Date(),
            state.settings.tradingCalendar.markets[stock.market ?? marketFromQuoteId(stock.quoteId)]
          )
          const displayedTotalProfit = hasPosition
            ? positionMetrics.totalProfit
            : state.portfolioPerformanceCache?.cumulativeProfitByQuoteId[stock.quoteId]
          const displayedProfitCurrency = hasPosition ? positionMetrics.currency : 'CNY'
          return (
            <section className="tray-summary-item" key={stock.quoteId}>
              <div className="tray-summary-heading">
                <div className="tray-summary-stock">
                  <strong>{stock.name}</strong>
                  <b className={valueClass(quote?.change)}>
                    <AnimatedNumber value={quote?.latest} formatValue={formatPrice} />（
                    <AnimatedNumber value={quote?.change} formatValue={formatSigned} />）
                  </b>
                </div>
                <span>
                  今日
                  <b className={valueClass(positionMetrics.todayProfit)}>
                    <AnimatedNumber
                      value={positionMetrics.todayProfit}
                      formattedValue={formatMoneyProfit(
                        positionMetrics.todayProfit,
                        positionMetrics.currency
                      )}
                    />
                  </b>
                  <b className={valueClass(positionMetrics.todayProfitPercent)}>
                    {formatPercent(positionMetrics.todayProfitPercent)}
                  </b>
                </span>
              </div>
              <div className="tray-summary-profit">
                <span>
                  持仓
                  <b>
                    <AnimatedNumber
                      value={positionMetrics.marketValue}
                      formattedValue={formatMoney(
                        positionMetrics.marketValue,
                        positionMetrics.currency
                      )}
                    />
                  </b>
                </span>
                <span>{formatShares(quantity)}</span>
                <span>
                  {hasPosition ? null : '已清仓收益'}
                  <b className={valueClass(displayedTotalProfit)}>
                    <AnimatedNumber
                      value={displayedTotalProfit}
                      formattedValue={formatMoneyProfit(
                        displayedTotalProfit,
                        displayedProfitCurrency
                      )}
                    />
                  </b>
                  {hasPosition ? (
                    <b className={valueClass(positionMetrics.profitPercent)}>
                      {formatPercent(positionMetrics.profitPercent)}
                    </b>
                  ) : null}
                </span>
              </div>
              {tSummaries.length ? (
                tSummaries.map(({ account: owner, metrics: tMetrics }) => (
                  <div className="tray-summary-t" key={owner.accountId}>
                    <span>
                      {tMetrics.direction === 'reverse' ? '反T' : '正T'}{' '}
                      {formatShares(tMetrics.remainingQuantity)}
                    </span>
                    <span>
                      {tMetrics.direction === 'reverse' ? '基准' : '成本'}{' '}
                      <AnimatedNumber value={tMetrics.averageCost} formatValue={formatCost} />
                    </span>
                    <span className={valueClass(tMetrics.floatingProfit)}>
                      浮动{' '}
                      <AnimatedNumber
                        value={tMetrics.floatingProfit}
                        formattedValue={formatMoneyProfit(
                          tMetrics.floatingProfit,
                          positionMetrics.currency
                        )}
                      />
                      {tMetrics.floatingProfitRate === null ? null : (
                        <small className="tray-summary-floating-rate">
                          ({formatPercent(tMetrics.floatingProfitRate)})
                        </small>
                      )}
                    </span>
                  </div>
                ))
              ) : (
                <div className="tray-summary-t is-empty">暂无进行中的 T 仓</div>
              )}
              {stopLoss?.reached ? (
                <div className="tray-summary-stop-loss">
                  <b>止损提醒</b>
                  <span>
                    ≤ {formatPrice(stopLoss.stopPrice)}，当前{' '}
                    <AnimatedNumber value={stopLoss.latest} formatValue={formatPrice} />
                  </span>
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
      {interactive ? (
        <footer className="menu-bar-footer">
          {error ? (
            <span role="status" className="menu-bar-error">
              {error}
            </span>
          ) : null}
          <div>
            <AppButton variant="plain" onClick={() => void stockApi.showMainWindow()}>
              打开见涨
            </AppButton>
            <AppButton variant="plain" disabled={refreshing} onClick={() => void refresh()}>
              {refreshing ? '刷新中…' : '立即刷新'}
            </AppButton>
          </div>
        </footer>
      ) : null}
    </aside>
  )
}
