/// <reference types="vite/client" />

import type { StockDesktopBridge } from './shared/state-changes'
import type { GistDialogBridge } from './shared/gist-confirmation'

declare global {
  const __JIANZHANG_MARKET_INSIGHT_ENABLED__: boolean
  const __JIANZHANG_AI_MODULE_ENABLED__: boolean
  const __JIANZHANG_AI_T_ADVICE_MODULE_ENABLED__: boolean
  const __JIANZHANG_ICON_VARIANT__: 'white' | 'red' | 'black'
  const __JIANZHANG_GITHUB_OAUTH_CLIENT_ID__: string

  interface Window {
    gistDialog?: GistDialogBridge
    stockApi?: StockDesktopBridge
  }
}

export {}
