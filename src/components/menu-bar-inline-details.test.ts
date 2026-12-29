import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_APP_SETTINGS,
  type AppState,
  type KlineResult,
  type StockQuote
} from '../shared/types'
import { toIntradayKlineResult } from '../shared/stock-chart-data'
import { getTraySummaryStocks } from '../lib/tray-summary'
import { MenuBarStockRow } from './MenuBarStockRow'
import { MiniPriceSparkline, StockQuoteDetails } from './TaskbarStockTooltip'

vi.mock('../lib/api', () => ({
  stockApi: {},
  dataCenter: { details: { orderBook: () => undefined } }
}))
const readKline = vi.hoisted(() => vi.fn((): { data?: KlineResult } => ({})))
vi.mock('../lib/data-center/detail-hooks', () => ({
  useDetailResource: () => ({ data: undefined }),
  useKlineResource: readKline
}))
vi.mock('../lib/data-center/hooks', () => ({
  useAppData: (select: (snapshot: { state: AppState }) => unknown) => select({ state }),
  useStockQuote: (quoteId: string) => quotes.find((quote) => quote.quoteId === quoteId),
  useStockTradingBook: (quoteId: string) => state.stockTradingBooks[quoteId],
  useAppSettings: () => state.settings,
  useAccountFeeData: () => ({
    securitiesAccounts: state.securitiesAccounts,
    feeSchemes: state.feeSchemes,
    settings: state.settings
  })
}))

const state: AppState = {
  settings: DEFAULT_APP_SETTINGS,
  watchlist: [
    {
      quoteId: '1.600519',
      code: '600519',
      name: '贵州茅台',
      marketLabel: '沪A',
      showInTaskbar: true,
      isPriority: false,
      showRadarSignals: true,
      position: { quantity: 100, cost: 1000, openedToday: false }
    },
    {
      quoteId: '0.300750',
      code: '300750',
      name: '宁德时代',
      marketLabel: '深A',
      showInTaskbar: true,
      isPriority: false,
      showRadarSignals: true,
      alertRules: [
        {
          id: 'up',
          metric: 'price',
          operator: 'gte',
          target: 350,
          enabled: true,
          status: 'triggered'
        },
        {
          id: 'down',
          metric: 'price',
          operator: 'lte',
          target: 300,
          enabled: true,
          status: 'triggered'
        }
      ]
    }
  ],
  watchlistGroups: [],
  stockTrackingProfiles: {},
  columnOrder: [],
  corporateActionApplications: {},
  stockTradingBooks: {},
  portfolioPerformanceCache: {
    schemaVersion: 2,
    generatedAt: '2026-11-05T10:00:00+08:00',
    cumulativeProfitByQuoteId: { '1.600519': 1250.5, '0.300750': -4500.25 }
  }
}
const quotes = [
  {
    quoteId: '1.600519',
    latest: 1247.52,
    change: 47.52,
    changePercent: 3.96,
    open: 1200,
    high: 1250,
    low: 1190,
    turnoverRate: 0.28,
    sector: { code: 'BK0896', name: '白酒', quoteId: '90.BK0896', changePercent: 0.67 },
    dataAt: '2026-10-21T15:00:00+08:00'
  }
] as StockQuote[]
const summaries = getTraySummaryStocks(state, quotes)

function details(index: number, embedded: boolean) {
  return createElement(StockQuoteDetails, {
    quoteId: summaries[index].stock.quoteId,
    embedded
  })
}

function row(index: number, expanded: boolean, status: 'closed' | 'live' = 'closed') {
  return createElement(
    MenuBarStockRow,
    {
      key: summaries[index].stock.quoteId,
      summary: summaries[index],
      status,
      panelVisible: true,
      expanded,
      onToggle: () => {}
    },
    details(index, true)
  )
}

describe('inline menu bar stock details', () => {
  it('shows a combined bell in the heading and per-rule bells only in embedded details', () => {
    expect(renderToStaticMarkup(row(0, false))).not.toContain('menu-bar-alert is-alert-')
    const collapsed = renderToStaticMarkup(row(1, false))
    expect(collapsed).toContain('menu-bar-alert is-alert-both')
    expect(collapsed).toMatch(
      /宁德时代<\/strong><span class="menu-bar-stock-code">300750<\/span><span class="menu-bar-alert is-alert-both"[\s\S]*menu-bar-intraday/
    )
    expect(collapsed).toContain('aria-label="股价提醒已触发"')
    expect(collapsed.match(/<button/g)).toHaveLength(1)
    const expanded = renderToStaticMarkup(row(1, true))
    expect(expanded).toContain('menu-bar-alert is-alert-gte')
    expect(expanded).toContain('menu-bar-alert is-alert-lte')
    expect(expanded).not.toContain('>股价提醒<')
    expect(renderToStaticMarkup(details(1, false))).toContain('<b>股价提醒</b>')
  })

  it('replaces the live badge with the full trading session in collapsed rows', () => {
    readKline.mockReturnValueOnce({
      data: toIntradayKlineResult('1.600519', '贵州茅台', [
        '2026-10-21 09:30,1200,1200,1200,1200,100,120000',
        '2026-10-21 11:30,1200,1250,1250,1200,100,125000',
        '2026-10-21 15:00,1250,1225,1250,1225,100,122500'
      ])
    })
    const html = renderToStaticMarkup(row(0, false, 'live'))
    expect(html).not.toContain('实时')
    expect(html).toContain('menu-bar-intraday is-up')
    expect(html).toContain('2026-10-21 分时走势')
    expect(html).toContain('<linearGradient')
    expect(html).toContain('d="M 1.00,18.00 36.00,2.00 71.00,10.00 L 71 20 L 1 20 Z"')
    expect(html).toContain('points="1.00,18.00 36.00,2.00 71.00,10.00"')
    expect(renderToStaticMarkup(row(0, true))).not.toContain('menu-bar-intraday')
  })

  it('does not present an earlier trading day as the current session', () => {
    readKline.mockReturnValueOnce({
      data: toIntradayKlineResult('1.600519', '贵州茅台', [
        '2026-10-20 09:30,1200,1200,1200,1200,100,120000',
        '2026-10-20 15:00,1200,1250,1250,1200,100,125000'
      ])
    })
    const html = renderToStaticMarkup(row(0, false))
    expect(html).toContain('暂无当日分时数据')
    expect(html).not.toContain('<polyline points="1.00,')
  })

  it('uses a full-row disclosure button and does not mount collapsed details', () => {
    const html = renderToStaticMarkup(row(0, false))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('hidden=""')
    expect(html).toContain('贵州茅台')
    expect(html).toContain('data-menu-bar-value="stockName">贵州茅台</strong>')
    expect(html).toContain('1,247.52')
    expect(html).not.toContain('最近15分钟')
    expect(html).not.toContain('已清仓收益')
    expect(html).not.toContain('menu-bar-cumulative-profit')
    expect(html).not.toContain('<article')
    expect(html.match(/<button/g)).toHaveLength(1)
  })

  it('shows complete market and position information inside the expanded row', () => {
    const html = renderToStaticMarkup(row(0, true))
    expect(html).toContain('aria-expanded="true"')
    expect(html).not.toContain('hidden=""')
    for (const label of [
      '今开',
      '最高',
      '最低',
      '换手',
      '最近15分钟',
      '五档盘口',
      '持仓',
      '市值',
      '收益率',
      '在主窗口查看'
    ]) {
      expect(html).toContain(label)
    }
    expect(html.match(/贵州茅台<\//g)).toHaveLength(1)
    expect(html).toContain('data-menu-bar-value="stockName">贵州茅台</strong>')
    expect(html).toContain('menu-bar-stock-market">沪A')
    expect(html).toContain('menu-bar-stock-time')
    expect(html).toContain('1,247.52')
    expect(html).toContain('taskbar-tooltip-inline-market')
    expect(html).toContain('is-expanded-chart')
    expect(html).toContain('<dd>0.28%</dd>')
    expect(html).not.toContain('taskbar-stock-tooltip-shell')
  })

  it('keeps unique disclosure/region relationships when only one row is expanded', () => {
    const html = renderToStaticMarkup(createElement('div', null, row(0, false), row(1, true)))
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1)
    expect(html.match(/<article/g)).toHaveLength(1)
    expect(html.match(/class="menu-bar-cumulative-profit"/g)).toHaveLength(1)
    const ids = [...html.matchAll(/aria-controls="([^"]+)"/g)].map((match) => match[1])
    expect(new Set(ids).size).toBe(2)
    ids.forEach((id) => expect(html).toContain(`id="${id}"`))
  })

  it('retains the standalone Windows identity and price header', () => {
    const standalone = renderToStaticMarkup(details(0, false))
    const embedded = renderToStaticMarkup(details(0, true))
    expect(standalone).toContain('贵州茅台')
    expect(standalone).toContain('taskbar-tooltip-price-row')
    expect(standalone).toContain('taskbar-tooltip-sector" title="白酒"')
    expect(standalone).toContain('<b class="is-up">+0.67%</b>')
    expect(standalone.split('</header>')[0]).not.toContain('taskbar-tooltip-sector')
    expect(standalone).toMatch(
      /taskbar-tooltip-price-change[\s\S]*\+3\.96%[\s\S]*taskbar-tooltip-sector/
    )
    expect(standalone).not.toContain('在主窗口查看')
    expect(embedded).not.toContain('贵州茅台')
    expect(embedded).not.toContain('<header')
    expect(embedded).toContain('taskbar-tooltip-price-row')
    expect(embedded).toContain('taskbar-tooltip-sector" title="白酒"')
    expect(embedded).toContain('<b class="is-up">+0.67%</b>')
    expect(embedded).toMatch(
      /taskbar-tooltip-price-change[\s\S]*\+3\.96%[\s\S]*taskbar-tooltip-sector/
    )
    expect(embedded).toContain('1,247.52')
    expect(embedded).toContain('taskbar-tooltip-today-label">今日')
    expect(standalone).toContain('taskbar-tooltip-inline-market')
    expect(standalone).toContain('is-expanded-chart')
    expect(standalone).toContain('taskbar-tooltip-today-label">今日')
    expect(standalone).not.toContain('data-menu-bar-value')
    const collapsed = renderToStaticMarkup(row(0, false))
    for (const field of ['price', 'change', 'changePercent', 'todayProfit']) {
      expect(collapsed.match(new RegExp(`data-menu-bar-value="${field}"`, 'g'))).toHaveLength(1)
      expect(embedded.match(new RegExp(`data-menu-bar-value="${field}"`, 'g'))).toHaveLength(1)
      const value = new RegExp(`data-menu-bar-value="${field}">(?:<[^>]+>)*([^<]+)</span>`)
      expect(collapsed.match(value)?.[1]).toBeDefined()
      expect(collapsed.match(value)?.[1]).toBe(embedded.match(value)?.[1])
    }
  })

  it.each([
    { index: 0, amount: '+¥1,250.50', color: 'is-up' },
    { index: 1, amount: '-¥4,500.25', color: 'is-down' }
  ])(
    'shows cached cumulative profit for stock $index in both title layouts',
    ({ index, amount, color }) => {
      const header = renderToStaticMarkup(details(index, false)).split('</header>')[0]
      expect(header).toContain('已清仓收益')
      expect(header).toContain(`<b class="${color}">${amount}</b>`)
      expect(header).not.toContain('animated-number')
      const title = renderToStaticMarkup(row(index, true)).split('</button>')[0]
      expect(title).toContain('已清仓收益（人民币）')
      expect(title).toContain(`<b class="${color}">`)
      expect(title).toContain('animated-number')
      expect(title).toContain(amount)
      const collapsed = renderToStaticMarkup(row(index, false))
      expect(collapsed).not.toContain('已清仓收益')
      expect(collapsed).not.toContain(amount)
    }
  )

  it.each([
    { cumulativeProfit: 0, amount: '+¥0.00' },
    { cumulativeProfit: null, amount: '--' },
    { cumulativeProfit: undefined, amount: '--' }
  ])(
    'keeps zero or missing cumulative profit neutral: $cumulativeProfit',
    ({ cumulativeProfit, amount }) => {
      const html = renderToStaticMarkup(
        createElement(MenuBarStockRow, {
          summary: { ...summaries[0], cumulativeProfit },
          status: 'closed',
          panelVisible: true,
          expanded: true,
          onToggle: () => {}
        })
      )
      const cumulative = html.match(/class="menu-bar-cumulative-profit"[\s\S]*?<\/b>/)?.[0]
      expect(cumulative).toContain('class="is-flat"')
      expect(cumulative).toContain(amount)
    }
  )
})

describe('expanded inline price chart', () => {
  it('marks the highest and lowest prices on the accessible area chart', () => {
    const html = renderToStaticMarkup(
      createElement(MiniPriceSparkline, { prices: [10, 10.5, 10.2, 11], expanded: true })
    )
    expect(html).toContain('viewBox="0 0 360 88"')
    expect(html).toContain('最近15分钟价格从 10 变化至 11，最高 11，最低 10')
    expect(html).toContain('<linearGradient')
    expect(html).toContain('M 4.00 68.00 L 121.33 44.00 L 238.67 58.40 L 356.00 20.00')
    expect(html).toContain('<circle class="is-extreme is-maximum" cx="356" cy="20"')
    expect(html).toContain('<circle class="is-extreme is-minimum" cx="4" cy="68"')
    expect(html).toContain('taskbar-tooltip-extreme-label is-maximum is-right-aligned')
    expect(html).toContain('最高 11</span>')
    expect(html).toContain('最低 10</span>')
    expect(html).not.toContain('taskbar-tooltip-stacked-values')
  })

  it('draws stable horizontal lines for single-point or unchanged prices', () => {
    for (const prices of [[10], [10, 10, 10]]) {
      const html = renderToStaticMarkup(
        createElement(MiniPriceSparkline, { prices, expanded: true })
      )
      expect(html).toContain('is-flat')
      expect(html).toContain('<path')
      expect(html).not.toMatch(/NaN|Infinity/)
    }
  })

  it('keeps missing chart data empty instead of drawing a fabricated curve', () => {
    const html = renderToStaticMarkup(
      createElement(MiniPriceSparkline, { prices: [], expanded: true })
    )
    expect(html).toContain('<dd>--</dd>')
    expect(html).not.toContain('<svg')
  })
})
