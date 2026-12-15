import { createHash } from 'node:crypto'
import { canonicalUserDataArchiveContent } from '../../src/shared/user-data-backup'

export interface UserDataArchiveMetadata {
  version: string
  generatedAt: string
}

export function getUserDataArchiveMetadata(content: string): UserDataArchiveMetadata {
  const document = JSON.parse(content) as { exportedAt?: string; applicationVersion?: string }
  // Generation time and application updates do not create a new data version.
  return {
    version: createHash('sha256')
      .update(canonicalUserDataArchiveContent(document), 'utf8')
      .digest('hex'),
    generatedAt: document.exportedAt ?? new Date().toISOString()
  }
}
