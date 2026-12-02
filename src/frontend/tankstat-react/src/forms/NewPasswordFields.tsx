import { useQuery } from '@apollo/client/react'
import LinearProgress from '@mui/material/LinearProgress'
import { useContext, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PasswordRequirementsDocument } from '../gql/generated.ts'
import { Field, FieldMessage } from './Field.tsx'
import { FormContext } from './formContext.ts'
import { PasswordInput } from './PasswordInput.tsx'
import { passwordStrength, type Score } from './passwordStrength.ts'

/** The floor of the password minimum: what a new password needs while the server's requirements are not known (a failed request). */
export const PASSWORD_FLOOR = 10

const LEVELS = ['veryWeak', 'weak', 'fair', 'good', 'strong'] as const
const BAR_COLOR: Record<Score, 'error' | 'warning' | 'success'> = { 0: 'error', 1: 'error', 2: 'warning', 3: 'success', 4: 'success' }

/**
 * A new password (or passphrase) and its repetition, each a PasswordInput with its own Show button (`autocomplete="new-password"` on
 * both). The new one says the minimum the administrators set before anything is typed (its hint, from the public `passwordRequirements`)
 * and checks it while typing, and once something is typed how strong it is (`passwordStrength`, advisory: it never stops the form), in
 * words with a bar beside them, both in its description. The repetition is `<name>Repeat`, and a different one is the field's own check
 * (`errors.password.mismatch`). Either check stops the form at the field, says why and sends nothing; the server judges both again.
 * A server that refuses it for a limit the page did not know (`password.tooShort`, `password.tooLong`, `backup.passphraseTooShort`, its
 * limit moved since the page read it, #321) has the refusal said at the field; the field then takes that limit for its hint and its own
 * check, and keeps it while the form is open: a minimum is never lowered, a maximum never raised.
 */
export function NewPasswordFields({
  name,
  label,
  repeatLabel,
  showLabel,
  required = true,
  personal = [],
  minLength,
  hint,
  tooShort,
}: {
  name: string
  label: string
  repeatLabel: string
  /** The Show buttons' label (the password's by default). */
  showLabel?: string
  required?: boolean
  /** The person's own address and name, which a strong password leaves out (none where the form does not know whose it is). */
  personal?: readonly (string | null | undefined)[]
  /** Another minimum than the sign-in's (a backup passphrase's): then the password requirements are not asked. */
  minLength?: number
  /** Another hint than "At least {{min}} characters.", with the minimum in force (it should say it). */
  hint?: (min: number) => string
  /** Another message for one under the minimum than the password's (a passphrase's), with the minimum in force. */
  tooShort?: (min: number) => string
}) {
  const { t } = useTranslation()
  const { data } = useQuery(PasswordRequirementsDocument, { fetchPolicy: 'cache-and-network', skip: minLength !== undefined })
  // The limits a refusal of the server named (#321): kept while the form is open, so typing or the next submit, which take the refusal
  // away, do not take its limit back. A minimum only goes up, a maximum only down.
  const refused = useContext(FormContext)?.refusalFor(name)?.args
  const [adopted, setAdopted] = useState<{ min?: number; max?: number }>({})
  const refusedMin = limitOf(refused?.min)
  const refusedMax = limitOf(refused?.max)
  if ((refusedMin !== undefined && refusedMin > (adopted.min ?? 0)) || (refusedMax !== undefined && refusedMax < (adopted.max ?? Infinity)))
    setAdopted({ min: Math.max(adopted.min ?? 0, refusedMin ?? 0) || undefined, max: Math.min(adopted.max ?? Infinity, refusedMax ?? Infinity) })
  const min = Math.max(minLength ?? data?.passwordRequirements.minLength ?? PASSWORD_FLOOR, adopted.min ?? 0)
  // A password's ceiling too (a passphrase has none): a longer one is said at the field, as a shorter one is, before anything is sent.
  const pageMax = minLength === undefined ? data?.passwordRequirements.maxLength : undefined
  const lowest = Math.min(pageMax ?? Infinity, adopted.max ?? Infinity)
  const max = Number.isFinite(lowest) ? lowest : undefined
  // What the first field holds now: the form brings every field's checks up to date before it validates, so the repetition reads it then.
  const first = useRef('')
  const [typed, setTyped] = useState('')
  // Where both may stay empty (a passphrase one is made up for), only spaces is empty too, as the server takes it: no check, no meter.
  const blank = (value: string) => !required && value.trim() === ''
  return (
    <>
      <Field
        name={name}
        label={label}
        required={required}
        hint={hint ? hint(min) : t('forms.password.requirements', { min })}
        invalid={{
          message: max !== undefined && typed.length > max ? t('errors.password.tooLong', { max }) : tooShort ? tooShort(min) : t('errors.password.tooShort', { min }),
          test: (value) => !blank(value) && value.length > 0 && (value.length < min || (max !== undefined && value.length > max)),
        }}
        extra={!blank(typed) && typed && <StrengthMeter password={typed} personal={personal} min={min} />}
      >
        <PasswordInput
          autoComplete="new-password"
          showLabel={showLabel}
          onChange={(e) => {
            first.current = e.target.value
            setTyped(e.target.value)
          }}
        />
      </Field>
      <Field
        name={`${name}Repeat`}
        label={repeatLabel}
        required={required}
        invalid={{ message: t('errors.password.mismatch'), test: (value) => !(blank(value) && blank(first.current)) && value !== first.current }}
      >
        <PasswordInput autoComplete="new-password" showLabel={showLabel} />
      </Field>
    </>
  )
}

/** A limit a refusal named, when it is a whole number above 0 (the arguments come from the server, untyped). */
function limitOf(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** How strong the typed password is: the words (and what to avoid) are the description; the bar only shows the same. */
function StrengthMeter({ password, personal, min }: { password: string; personal: readonly (string | null | undefined)[]; min: number }) {
  const { t } = useTranslation()
  const { score, reasons } = passwordStrength(password, personal, min)
  return (
    <FieldMessage component="div">
      <LinearProgress
        aria-hidden
        variant="determinate"
        value={(score + 1) * 20}
        color={BAR_COLOR[score]}
        sx={{ height: 4, borderRadius: 2, my: 0.5, maxWidth: 240 }}
      />
      {[t('forms.password.strength.label', { level: t(`forms.password.strength.levels.${LEVELS[score]}`) }), ...reasons.slice(0, 2).map((r) => t(`forms.password.strength.reasons.${r}`))].join(' ')}
    </FieldMessage>
  )
}
