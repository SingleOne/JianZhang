import type { CorporateActionCandidate } from './types'
import { officialResearchURL, type MobileCorporateAction } from './mobile-research'
import {
  CORPORATE_ACTION_STATUS_LABELS,
  CORPORATE_ACTION_TYPE_LABELS
} from '../lib/corporate-actions'

function corporateActionTerms(
  terms: CorporateActionCandidate['terms'] | undefined
): string | undefined {
  if (!terms) return undefined
  if (terms.kind === 'cashDividend' && terms.amountPerShare.value !== undefined) {
    return '每股 ' + terms.amountPerShare.value + ' ' + (terms.currency.value ?? '')
  }
  if (terms.kind === 'shareRatio' && terms.oldShares.value && terms.newShares.value) {
    return terms.oldShares.value + ' 股变为 ' + terms.newShares.value + ' 股'
  }
  if (terms.kind === 'rightsIssue' && terms.subscriptionPrice.value !== undefined) {
    return '认购价 ' + terms.subscriptionPrice.value + ' ' + (terms.currency.value ?? '')
  }
  return undefined
}

export function mobileCorporateAction(
  candidate: CorporateActionCandidate,
  account?: string
): MobileCorporateAction {
  const evidence = candidate.evidence?.find((item) => officialResearchURL(item.url))
  return {
    id: candidate.id,
    title: candidate.title,
    type: CORPORATE_ACTION_TYPE_LABELS[candidate.type] ?? candidate.type,
    status: CORPORATE_ACTION_STATUS_LABELS[candidate.status] ?? candidate.status,
    announcementDate: candidate.announcementDate,
    exDate: candidate.exDate,
    payableDate: candidate.payableDate,
    effectiveDate: candidate.effectiveDate,
    recordDate: candidate.recordDate,
    electionDeadline: candidate.electionDeadline,
    account,
    terms: corporateActionTerms(candidate.terms),
    source: evidence?.source,
    url: officialResearchURL(evidence?.url),
    warning: candidate.warning
  }
}
