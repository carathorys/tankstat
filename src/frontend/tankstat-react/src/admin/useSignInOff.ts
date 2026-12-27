import { useQuery } from '@apollo/client/react'
import { SessionDocument } from '../gql/generated.ts'

/** Whether the server runs with sign-in off (#349): everyone may use the Backups page, and a restore asks for the one-time code. Undefined until the session is known. */
export function useSignInOff(): boolean | undefined {
  const mode = useQuery(SessionDocument).data?.session.mode
  return mode === undefined ? undefined : mode === 'NONE'
}
