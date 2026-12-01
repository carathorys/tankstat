import { CombinedGraphQLErrors } from '@apollo/client/errors'
import { describe, expect, it } from 'vitest'
import { fieldsOf, refusalOf } from '../../src/forms/refusals.ts'
import { ApiError } from '../../src/pictures/ApiError.ts'

const graphQLError = (key: string | undefined, args?: Record<string, unknown>) =>
  new CombinedGraphQLErrors({ errors: [{ message: 'Refused.', extensions: { code: 'VALIDATION_FAILED', ...(key ? { key } : {}), ...(args ? { args } : {}) } }] })

describe('the fields a refusal is about (#321)', () => {
  it('names several fields for a key, in the order the form looks for them', () => {
    expect(fieldsOf(graphQLError('password.tooShort', { min: 14 }))).toEqual(['password', 'next'])
    expect(fieldsOf(graphQLError('password.tooLong', { max: 128 }))).toEqual(['password', 'next'])
    expect(fieldsOf(graphQLError('backup.passphraseTooShort', { min: 20 }))).toEqual(['passphrase'])
  })

  it('keeps the earlier keys at their one field', () => {
    expect(fieldsOf(graphQLError('vehicle.nameRequired'))).toEqual(['name'])
    expect(fieldsOf(new ApiError('cost.discountWithoutAmount', {}, 'Refused.', 400))).toEqual(['discount'])
  })

  it('names none for what the page cannot check, an unknown key, or an error without a key', () => {
    expect(fieldsOf(graphQLError('password.currentIncorrect'))).toEqual([])
    expect(fieldsOf(graphQLError('password.mismatch'))).toEqual([])
    expect(fieldsOf(graphQLError('something.new'))).toEqual([])
    expect(fieldsOf(graphQLError(undefined))).toEqual([])
    expect(fieldsOf(new Error('the network'))).toEqual([])
    expect(fieldsOf(undefined)).toEqual([])
  })

  it('reads the key and the limit the refusal names, from GraphQL and from a file endpoint alike', () => {
    expect(refusalOf(graphQLError('backup.passphraseTooShort', { min: 20 }))).toEqual({ key: 'backup.passphraseTooShort', args: { min: 20 } })
    expect(refusalOf(new ApiError('password.tooLong', { max: 128 }, 'Refused.', 400))).toEqual({ key: 'password.tooLong', args: { max: 128 } })
    expect(refusalOf(graphQLError('vehicle.nameRequired'))).toEqual({ key: 'vehicle.nameRequired', args: {} })
    expect(refusalOf(new Error('the network'))).toBeUndefined()
  })
})
