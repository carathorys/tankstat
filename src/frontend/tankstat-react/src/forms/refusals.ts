import { CombinedGraphQLErrors } from '@apollo/client/errors'
import { ApiError } from '../pictures/ApiError.ts'

/**
 * The fields a server's refusal may be about, by its key: the server's refusal of a check the page makes too (a required value, a minimum,
 * a maximum), which the form let through because the server needs it only in some cases, or because the server's limit moved since the
 * page read it (#321). It is said at that field, as the form's own checks are, not under the form. Field names are the forms' own; a key
 * may name several (a new password is `password` in most forms, `next` in *Change password*), and the first the form holds takes it.
 * A refusal of something the page cannot check (a wrong current password, an e-mail in use, an odometer out of order) is not here: it
 * stays under the form.
 */
const FIELDS_OF_KEY: Readonly<Record<string, readonly string[]>> = {
  'vehicle.nameRequired': ['name'],
  'expense.titleRequired': ['title'],
  'cost.discountWithoutAmount': ['discount'],
  'cost.discountNegative': ['discount'],
  'recurring.titleRequired': ['title'],
  'recurring.odometerRequired': ['lastDoneOdometer'],
  'recurring.doneOdometerRequired': ['odometer'],
  'chart.titleRequired': ['title'],
  'chart.datesRequired': ['from'],
  'backup.passphraseRequired': ['passphrase'],
  'backup.passphraseTooShort': ['passphrase'],
  'backup.keyRequired': ['secret'],
  'password.tooShort': ['password', 'next'],
  'password.tooLong': ['password', 'next'],
}

/** A submit's refusal as the server keyed it: its key and its arguments (the limit it names), if it has a key. */
export function refusalOf(error: unknown): { key: string; args: Readonly<Record<string, unknown>> } | undefined {
  const first = CombinedGraphQLErrors.is(error) ? error.errors[0] : undefined
  const key = first ? first.extensions?.key : error instanceof ApiError ? error.key : undefined
  if (typeof key !== 'string') return undefined
  const args = first ? first.extensions?.args : error instanceof ApiError ? error.args : undefined
  return { key, args: args !== null && typeof args === 'object' ? (args as Record<string, unknown>) : {} }
}

/** The fields (by their `name`) a submit's refusal may be about, in order: the form says it at the first it holds. */
export function fieldsOf(error: unknown): readonly string[] {
  const refusal = refusalOf(error)
  return refusal ? (FIELDS_OF_KEY[refusal.key] ?? []) : []
}
