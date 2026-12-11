export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  return value >= 100 ? value.toFixed(2) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

export function formatCost(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  return value.toFixed(4)
}

export function formatSigned(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return '--'
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  return `${formatSigned(value)}%`
}

export function formatAmount(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(2)}亿`
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)}万`
  return value.toLocaleString('zh-CN')
}

export function formatSignedAmount(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  if (value === 0) return '0'
  return `${value >= 0 ? '+' : '-'}${formatAmount(Math.abs(value))}`
}

export function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  const absolute = Math.abs(value)
  const digits = absolute >= 100 ? 2 : 3
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits
  })
}

export function formatProfit(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  return `${value >= 0 ? '+' : ''}${formatCurrency(value)}`
}

export function formatMoney(
  value: number | null | undefined,
  currency: import('../shared/stock-market').StockCurrency
): string {
  if (value === null || value === undefined) return '--'
  const symbols = { CNY: '¥', HKD: 'HK$', USD: 'US$' } as const
  return `${symbols[currency]}${formatCurrency(value)}`
}

export function formatMoneyProfit(
  value: number | null | undefined,
  currency: import('../shared/stock-market').StockCurrency
): string {
  if (value === null || value === undefined) return '--'
  const symbols = { CNY: '¥', HKD: 'HK$', USD: 'US$' } as const
  return `${value >= 0 ? '+' : '-'}${symbols[currency]}${formatCurrency(Math.abs(value))}`
}

export function formatShares(value: number | null | undefined): string {
  if (value === null || value === undefined) return '--'
  return `${value.toLocaleString('zh-CN')} 股`
}

export function formatVolume(
  value: number | null | undefined,
  unit: 'lot' | 'share' = 'lot'
): string {
  if (value === null || value === undefined) return '--'
  if (unit === 'share') {
    if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(2)}亿股`
    if (value >= 10_000) return `${(value / 10_000).toFixed(2)}万股`
    return `${value.toLocaleString('zh-CN')}股`
  }
  return `${(value / 10_000).toFixed(2)}万手`
}

export function formatUpdateTime(iso?: string): string {
  if (!iso) return '--:--:--'
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(new Date(iso))
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '--'
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return '--'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date)
}
