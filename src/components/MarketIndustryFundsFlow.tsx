import { useState } from 'react'
import { formatSignedAmount } from '../lib/format'
import type { IndustryFundsFlow } from '../shared/market-funds-flow'
import { AppButton } from './AppButton'

const INDUSTRY_FLOW_PREVIEW_COUNT = 6

interface MarketIndustryFundsFlowProps {
  data: IndustryFundsFlow | null
  loading: boolean
  error: string | null
}

export default function MarketIndustryFundsFlow({
  data,
  loading,
  error
}: MarketIndustryFundsFlowProps) {
  const [showAll, setShowAll] = useState(false)
  const industries = data?.industries ?? []
  const leaders = [
    ...industries.filter((item) => item.mainNetInflow > 0).slice(0, INDUSTRY_FLOW_PREVIEW_COUNT),
    ...industries.filter((item) => item.mainNetInflow < 0).slice(-INDUSTRY_FLOW_PREVIEW_COUNT)
  ]
  const preview = leaders.length ? leaders : industries.slice(0, INDUSTRY_FLOW_PREVIEW_COUNT)
  const columns = showAll ? industries : preview
  const maximum = Math.max(1, ...columns.map((item) => Math.abs(item.mainNetInflow)))

  return (
    <section
      className="market-funds-section"
      aria-labelledby="market-industry-funds-title"
      aria-busy={loading}
    >
      <div className="market-distribution-section-heading">
        <h3 id="market-industry-funds-title">行业资金流分布</h3>
        <span>板块主力净流入 · 当日累计</span>
        {industries.length > preview.length ? (
          <AppButton
            variant="secondary"
            className="market-industry-funds-toggle"
            aria-controls="market-industry-funds-chart"
            aria-expanded={showAll}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? '收起' : '全部行业'}
          </AppButton>
        ) : null}
      </div>
      {error ? (
        <p className="market-distribution-error" role="alert">
          {error}。{data ? '下方为上次获取的数据。' : '请点击刷新重试。'}
        </p>
      ) : null}
      {data ? (
        <>
          <ul
            key={showAll ? 'all' : 'preview'}
            id="market-industry-funds-chart"
            className="market-industry-funds-chart"
            aria-label="行业板块主力净流入，零轴上方为净流入，下方为净流出"
            tabIndex={0}
          >
            {columns.map(({ code, name, mainNetInflow }) => {
              const direction =
                mainNetInflow > 0 ? 'is-up' : mainNetInflow < 0 ? 'is-down' : 'is-flat'
              const height = (Math.abs(mainNetInflow) / maximum) * 50
              return (
                <li key={code} className="market-industry-funds-column">
                  <span className="market-industry-funds-track" aria-hidden="true">
                    <span
                      className={'market-industry-funds-bar ' + direction}
                      style={{ height: height + '%' }}
                    />
                  </span>
                  <span className="market-industry-funds-name">{name}</span>
                  <strong className={direction}>{formatSignedAmount(mainNetInflow)}元</strong>
                </li>
              )
            })}
          </ul>
          <p className="market-distribution-source">
            来源：东方财富{data.source === 'eastmoney-mirror' ? '（镜像节点）' : ''}
            {data.tradingDate ? ' · 数据日期：' + data.tradingDate : ''}
            {' · 显示 ' + columns.length + ' / ' + industries.length + ' 个行业'}
          </p>
        </>
      ) : loading ? (
        <p className="market-distribution-empty" role="status">
          正在获取行业资金流…
        </p>
      ) : null}
    </section>
  )
}
