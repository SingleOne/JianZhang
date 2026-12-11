import type { FundsFlowResult } from './types'

export interface StockFundsFlowPayload {
  data?: { name?: string; klines?: string[] } | null
}

export function stockFundsFlowURL(quoteId: string, mirror = false): string {
  const host = mirror ? 'push2delay.eastmoney.com' : 'push2.eastmoney.com'
  return `https://${host}/api/qt/stock/fflow/kline/get?secid=${encodeURIComponent(quoteId)}&lmt=0&klt=1&fields1=f1%2Cf2%2Cf3%2Cf7&fields2=f51%2Cf52%2Cf53%2Cf54%2Cf55`
}

export function parseStockFundsFlow(
  quoteId: string,
  payload: StockFundsFlowPayload
): FundsFlowResult {
  const rows = (payload.data?.klines ?? [])
    .flatMap((line) => {
      const [time, main, small, medium, large] = line.split(',')
      if (
        !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(time) ||
        [main, small, medium, large].some(
          (value) => !value?.trim() || !Number.isFinite(Number(value))
        )
      ) {
        return []
      }
      return [
        {
          time,
          main: Number(main),
          superLarge: Number(main) - Number(large),
          large: Number(large),
          medium: Number(medium),
          small: Number(small)
        }
      ]
    })
    .sort((a, b) => a.time.localeCompare(b.time))
  const tradingDate = rows.at(-1)?.time.slice(0, 10)
  if (!tradingDate) throw new Error('行情服务未返回资金流向数据')
  return {
    quoteId,
    name: payload.data?.name ?? '',
    tradingDate,
    points: rows.filter(({ time }) => time.startsWith(tradingDate))
  }
}
