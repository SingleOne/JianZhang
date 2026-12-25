import { LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AppButton } from '../components/AppButton'
import { ActiveConfirmDialog } from '../components/ConfirmDialog'
import { ensureAppThemeStyles, getResolvedAppTheme } from '../lib/theme'
import type { GistConfirmation } from '../shared/gist-confirmation'
import { renderWindow } from './render-window'
import '../styles.css'
import '../styles/app-feedback.css'
import '../components/ConfirmDialog.css'
import './gist-confirm.css'

function GistDialog({ pending }: { pending: Promise<GistConfirmation> }) {
  const [request, setRequest] = useState<GistConfirmation>()
  const [loading, setLoading] = useState(false)
  const dialog = window.gistDialog!

  useEffect(() => {
    // The main process reports preparation failures and closes this window.
    void pending.then(setRequest).catch(() => undefined)
  }, [pending])

  useEffect(() => {
    if (request) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dialog.respond(false)
    }
    document.addEventListener('keydown', cancel)
    return () => document.removeEventListener('keydown', cancel)
  }, [dialog, request])

  if (!request) {
    return (
      <div className="gist-preparing" role="status">
        <LoaderCircle className="is-spinning" size={24} />
        正在读取 Gist 备份信息…
        <AppButton onClick={() => dialog.respond(false)}>取消</AppButton>
      </div>
    )
  }
  return (
    <ActiveConfirmDialog
      request={request}
      loading={loading}
      onFinish={(confirmed) => {
        setLoading(confirmed)
        dialog.respond(confirmed)
      }}
    />
  )
}

export async function renderGistConfirmation(): Promise<void> {
  document.documentElement.classList.add('gist-confirm-mode')
  await ensureAppThemeStyles(getResolvedAppTheme())
  renderWindow(<GistDialog pending={window.gistDialog!.getConfirmation()} />)
}
