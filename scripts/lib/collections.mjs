/**
 * Legal Knowledge collection registry for coherence-intake.
 */
import path from 'node:path'
import { LEGAL_KNOWLEDGE_ROOT } from './knowledge-fs.mjs'

/** @typedef {'primary' | 'secondary' | 'tertiary'} Authority */

/**
 * @type {Array<{
 *   id: string
 *   folder: string
 *   authority: Authority
 *   bulk?: boolean
 *   label: string
 * }>}
 */
export const COLLECTIONS = [
  {
    id: 'uk-visas-immigration',
    folder: 'UK Visas and Immigration',
    authority: 'primary',
    label: 'UK Visas and Immigration',
  },
  {
    id: 'govuk',
    folder: 'GOV.UK',
    authority: 'primary',
    label: 'GOV.UK',
  },
  {
    id: 'citizens-advice',
    folder: 'Citizens Advice',
    authority: 'secondary',
    label: 'Citizens Advice',
  },
  {
    id: 'advicenow',
    folder: 'AdviceNow',
    authority: 'secondary',
    label: 'AdviceNow',
  },
  {
    id: 'shelter',
    folder: 'Shelter',
    authority: 'secondary',
    label: 'Shelter',
  },
  {
    id: 'acas',
    folder: 'ACAS',
    authority: 'secondary',
    label: 'ACAS',
  },
  {
    id: 'moneyhelper',
    folder: 'MoneyHelper',
    authority: 'secondary',
    label: 'MoneyHelper',
  },
  {
    id: 'ehrc',
    folder: 'EHRC',
    authority: 'secondary',
    label: 'EHRC',
  },
  {
    id: 'cpr',
    folder: 'Civil Procedure Rules',
    authority: 'primary',
    label: 'Civil Procedure Rules',
  },
  {
    id: 'sentencing-council',
    folder: 'Sentencing Council',
    authority: 'primary',
    label: 'Sentencing Council',
  },
  {
    id: 'legislation-govuk',
    folder: 'legislation.gov.uk',
    authority: 'primary',
    bulk: true,
    label: 'legislation.gov.uk',
  },
  {
    id: 'lawhive',
    folder: 'Lawhive',
    authority: 'tertiary',
    label: 'Lawhive',
  },
  {
    id: 'taylor-rose',
    folder: 'Taylor Rose',
    authority: 'tertiary',
    label: 'Taylor Rose',
  },
  {
    id: 'wiki-guides',
    folder: 'Wiki Guides',
    authority: 'secondary',
    label: 'Wiki Guides',
  },
]

export const AUTHORITY_WEIGHT = {
  primary: 1.0,
  secondary: 0.72,
  tertiary: 0.45,
}

export function getCollection(id) {
  return COLLECTIONS.find((c) => c.id === id) || null
}

export function collectionRoot(collection) {
  return path.join(LEGAL_KNOWLEDGE_ROOT, collection.folder)
}
