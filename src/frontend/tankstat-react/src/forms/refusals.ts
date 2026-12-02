import { CombinedGraphQLErrors } from '@apollo/client/errors'
import { ApiError } from '../pictures/ApiError.ts'

/**
 * The fields a server's refusal is about, by its key: a refusal of a check the page makes too (a required value, a minimum, a maximum),
 * whose limit the server may have moved since the page read it, is said at its field, as the form's own checks are, not under the form.
 * Field names are the forms' own; a key names every field it can be about (a new password is `password` or `next`), and the first one the
 * form holds says it - a form holding none of them keeps the message under the form.
 */
const FIELD_OF_KEY: Readonly<Record<string, readonly string[]>> = {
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
  'backup.keyRequired': ['secret'],
  'backup.passphraseTooShort': ['passphrase'],
  'password.tooShort': ['password', 'next'],
  'password.tooLong': ['password', 'next'],
}

/** The key and arguments of a refusal the server answered, from a GraphQL error or a REST one. */
function saidBy(error: unknown): { key: string; args: Readonly<Record<string, unknown>> } | undefined {
  const one = CombinedGraphQLErrors.is(error) ? error.errors[0]?.extensions : error instanceof ApiError ? { key: error.key, args: error.args } : undefined
  return typeof one?.key === 'string' ? { key: one.key, args: (one.args ?? {}) as Readonly<Record<string, unknown>> } : undefined
}

/** The field (by its `name`) a submit's refusal names, if any: the first of the fields its key is about that `held` says the form holds. */
export function fieldOf(error: unknown, held: (name: string) => boolean): string | undefined {
  const said = saidBy(error)
  return said ? FIELD_OF_KEY[said.key]?.find(held) : undefined
}

/** The arguments the server sent with its refusal (`{min}`, `{max}`), so a field can adopt a limit the server moved. */
export function argsOf(error: unknown): Readonly<Record<string, unknown>> | undefined {
  return saidBy(error)?.args
}
