import { describe, expect, it } from 'vitest'
import { combineMarketTurnoverHistory, readTencentDailyTurnover } from './market-funds-flow'

describe('market turnover history', () => {
  it('combines paired trading days and includes today only after the A-share close', () => {
    const shanghai = [
      { date: '2026-12-11', amount: 100 },
      { date: '2026-12-10', amount: 120 },
      { date: '2026-12-10', amount: 130 },
      { date: '2026-12-09', amount: 140 },
      { date: '2026-12-08', amount: 0 }
    ]
    const shenzhen = [
      { date: '2026-12-10', amount: 50 },
      { date: '2026-12-11', amount: 30 },
      { date: '2026-12-08', amount: 80 }
    ]
    const beforeClose = new Date('2026-12-11T14:59:00+08:00')
    const afterClose = new Date('2026-12-11T15:00:00+08:00')
    expect(
      combineMarketTurnoverHistory(shanghai, shenzhen, 'eastmoney-mirror', beforeClose).points
    ).toEqual([{ date: '2026-12-10', amount: 180 }])
    expect(
      combineMarketTurnoverHistory(shanghai, shenzhen, 'eastmoney-mirror', afterClose)
    ).toMatchObject({
      source: 'eastmoney-mirror',
      points: [
        { date: '2026-12-10', amount: 180 },
        { date: '2026-12-11', amount: 130 }
      ]
    })
  })

  it('uses the cumulative turnover field only for Tencent sessions with an ending quote', () => {
    expect(
      readTencentDailyTurnover(
        {
          code: 0,
          data: {
            sh000002: {
              data: [
                { date: '20261210', data: ['1459 2 16 900', '1500 2 17 1000'] },
                { date: '20261211', data: ['1445 2 7 200'] }
              ]
            }
          }
        },
        'sh000002'
      )
    ).toEqual([{ date: '2026-12-10', amount: 1000 }])
  })
})
