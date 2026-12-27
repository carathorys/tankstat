import { useTranslation } from 'react-i18next'
import { Field } from '../forms/Field.tsx'
import { FieldInput } from '../forms/FieldInput.tsx'

/**
 * The one-time code of the server's log, which a restore needs with sign-in off (#349): no administrator exists to ask. Its hint quotes the
 * start of the log line (`RestoreStep`). The code is only ever held by the page: never stored, never in the address.
 */
export function RestoreCodeField({ disabled }: { disabled?: boolean }) {
  const { t } = useTranslation()
  return (
    <Field name="code" required label={t('setup.code')} hint={t('admin.backups.codeWhere')}>
      <FieldInput autoComplete="off" spellCheck={false} disabled={disabled} />
    </Field>
  )
}
