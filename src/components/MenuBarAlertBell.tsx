import { BellRing } from 'lucide-react'
import type { TriggeredStockAlertDirection } from '../lib/stock-alerts'

export function MenuBarAlertBell({ direction }: { direction: TriggeredStockAlertDirection }) {
  return (
    <span
      className={`menu-bar-alert is-alert-${direction}`}
      role="img"
      aria-label="股价提醒已触发"
      title="股价提醒已触发"
    >
      <BellRing size={15} aria-hidden="true" />
    </span>
  )
}
