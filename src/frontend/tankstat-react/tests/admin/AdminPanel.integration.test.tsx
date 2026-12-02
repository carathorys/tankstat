import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { graphql } from '../support/graphql.ts'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import App from '../../src/App.tsx'
import { server } from '../support/server.ts'
import { fakeVehicleBackend, gqlError, healthHandler, renderWithApollo, sessionHandler, user } from '../support/mocks.tsx'

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const users = [
  { id: 'u1', provider: 'LOCAL', email: 'alice@example.com', displayName: 'Alice', isAdmin: true, isDisabled: false, avatarUrl: null },
  { id: 'u2', provider: 'LOCAL', email: 'bob@example.com', displayName: 'Bob', isAdmin: false, isDisabled: false, avatarUrl: null },
  { id: 'u3', provider: 'OIDC', email: 'carol@example.com', displayName: 'Carol', isAdmin: false, isDisabled: false, avatarUrl: null },
]

/** `emailFailed`: the server tried to e-mail the link and could not (which needs SMTP and the public address, so the link has a URL). */
function adminServer({ canSetUserPasswords = false, emailFailed = false }: { canSetUserPasswords?: boolean; emailFailed?: boolean } = {}) {
  const calls: Record<string, unknown[]> = {}
  const record = (name: string, vars: unknown) => (calls[name] ??= []).push(vars)
  server.use(
    sessionHandler('STANDALONE', () => user({ isAdmin: true })),
    healthHandler,
    ...fakeVehicleBackend().handlers,
    graphql.query('Admin', () =>
      HttpResponse.json({
        data: {
          users,
          canSetUserPasswords,
          accessSettings: { defaultLevelForOthers: 'NONE' },
          accessGrants: [{ id: 'g1', ownerId: 'u2', granteeId: 'u1', level: 'VIEW' }],
        },
      }),
    ),
    graphql.mutation('SetUserAdmin', ({ variables }) => {
      record('SetUserAdmin', variables)
      return HttpResponse.json({ data: { setUserAdmin: { id: variables.userId } } })
    }),
    graphql.mutation('SetUserDisabled', ({ variables }) => {
      record('SetUserDisabled', variables)
      return HttpResponse.json({ data: { setUserDisabled: { id: variables.userId } } })
    }),
    graphql.mutation('SetDefaultAccess', ({ variables }) => {
      record('SetDefaultAccess', variables)
      return HttpResponse.json({ data: { setDefaultAccess: { defaultLevelForOthers: variables.level } } })
    }),
    graphql.mutation('SetAccessGrant', ({ variables }) => {
      record('SetAccessGrant', variables)
      return HttpResponse.json({ data: { setAccessGrant: true } })
    }),
    graphql.mutation('CreateUser', ({ variables }) => {
      record('CreateUser', variables)
      return HttpResponse.json({ data: { createUser: { user: { id: 'u9' }, reset: { token: 'tok.en', url: emailFailed ? 'https://tank.test/?resetToken=tok.en' : null, emailSent: false, emailFailed } } } })
    }),
    graphql.mutation('UpdateUser', ({ variables }) => {
      record('UpdateUser', variables)
      return HttpResponse.json({ data: { updateUser: { id: variables.input.userId } } })
    }),
    graphql.mutation('SetUserPassword', ({ variables }) => {
      record('SetUserPassword', variables)
      return HttpResponse.json({ data: { setUserPassword: true } })
    }),
    graphql.mutation('DeleteUser', ({ variables }) => {
      record('DeleteUser', variables)
      return HttpResponse.json({ data: { deleteUser: true } })
    }),
    graphql.mutation('IssuePasswordReset', ({ variables }) => {
      record('IssuePasswordReset', variables)
      return HttpResponse.json({ data: { issuePasswordReset: { token: 'reset.tok', url: 'https://tank.test/?resetToken=reset.tok', emailSent: false, emailFailed } } })
    }),
  )
  return calls
}

/** A Select renders its options in a portal on the document body. */
const choose = async (ui: ReturnType<typeof userEvent.setup>, control: string, option: string) => {
  await ui.click(screen.getByRole('combobox', { name: control }))
  await ui.click(await screen.findByRole('option', { name: option }))
}

const panel = async () => within(await screen.findByRole('region', { name: 'People' }))

it('lists users and the access rules for administrators', async () => {
  const ui = userEvent.setup()
  adminServer()
  renderWithApollo(<App />, '/admin/people')

  const admin = await panel()
  await admin.findByText('bob@example.com')
  expect(admin.getByRole('checkbox', { name: 'Administrator: Alice' })).toBeChecked()
  expect(admin.getByRole('checkbox', { name: 'Administrator: Bob' })).not.toBeChecked()

  await ui.click(admin.getByRole('tab', { name: /Access/ }))
  expect(await admin.findByText(/Alice may view the data of Bob/)).toBeInTheDocument()
  expect(admin.getByRole('combobox', { name: 'Default access for everyone' })).toHaveTextContent('nothing')
})

it('promotes and disables users', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.click(await admin.findByRole('checkbox', { name: 'Administrator: Bob' }))
  await ui.click(admin.getByRole('checkbox', { name: 'Disabled: Bob' }))

  expect(calls.SetUserAdmin).toEqual([{ userId: 'u2', isAdmin: true }])
  expect(calls.SetUserDisabled).toEqual([{ userId: 'u2', disabled: true }])
})

it('changes the default access and manages grants', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.click(await admin.findByRole('tab', { name: /Access/ }))
  await choose(ui, 'Default access for everyone', 'view')
  await ui.click(admin.getByRole('button', { name: 'Revoke' }))
  await choose(ui, 'Grant to', 'Carol')
  await choose(ui, 'Data owner', 'Bob')
  await choose(ui, 'Level', 'view and edit')
  await ui.click(admin.getByRole('button', { name: 'Grant access' }))

  expect(calls.SetDefaultAccess).toEqual([{ level: 'VIEW' }])
  expect(calls.SetAccessGrant).toEqual([
    { input: { ownerId: 'u2', granteeId: 'u1', level: 'NONE' } },
    { input: { ownerId: 'u2', granteeId: 'u3', level: 'EDIT' } },
  ])
})

it('creates a user and shows the one-time setup link when no e-mail was sent', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.type(await admin.findByLabelText('E-mail'), 'dave@example.com')
  await ui.type(admin.getByLabelText('Name'), 'Dave')
  await ui.click(admin.getByRole('button', { name: 'Create user' }))

  expect(await admin.findByText(/Hand this one-time link/)).toBeInTheDocument()
  expect(admin.getByText(/resetToken=tok\.en/)).toBeInTheDocument()
  expect(calls.CreateUser).toEqual([{ input: { email: 'dave@example.com', displayName: 'Dave', isAdmin: false } }])
})

it('says that the e-mail could not be sent, and still shows the link, when the mail server refused it', async () => {
  const ui = userEvent.setup()
  adminServer({ emailFailed: true })
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.type(await admin.findByLabelText('E-mail'), 'dave@example.com')
  await ui.type(admin.getByLabelText('Name'), 'Dave')
  await ui.click(admin.getByRole('button', { name: 'Create user' }))

  // A warning, not a success: the link still has to be handed over.
  const warning = await admin.findByRole('alert')
  expect(warning).toHaveTextContent('The e-mail could not be sent (the server log says why). Hand this one-time link to the user:')
  expect(warning).toHaveTextContent('https://tank.test/?resetToken=tok.en')
  expect(admin.queryByText(/The link was e-mailed/)).not.toBeInTheDocument()
})

it('says the same when the e-mail with a reset link could not be sent', async () => {
  const ui = userEvent.setup()
  adminServer({ emailFailed: true })
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.click(await admin.findByRole('button', { name: 'Reset link for Bob' }))

  const warning = await admin.findByRole('alert')
  expect(warning).toHaveTextContent('The e-mail could not be sent')
  expect(warning).toHaveTextContent('https://tank.test/?resetToken=reset.tok')
})

it('issues a reset link only for local users', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await admin.findByText('carol@example.com')
  expect(admin.queryByRole('button', { name: 'Reset link for Carol' })).not.toBeInTheDocument() // OIDC user
  await ui.click(admin.getByRole('button', { name: 'Reset link for Bob' }))

  expect(await admin.findByText(/reset\.tok/)).toBeInTheDocument()
  expect(calls.IssuePasswordReset).toEqual([{ userId: 'u2' }])
})

it('shows the server error when an action is refused', async () => {
  const ui = userEvent.setup()
  adminServer()
  server.use(
    graphql.mutation('SetUserAdmin', () => HttpResponse.json(gqlError('You cannot remove your own administrator rights.', 'VALIDATION_FAILED'))),
  )
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.click(await admin.findByRole('checkbox', { name: 'Administrator: Alice' }))

  expect(await admin.findByRole('alert')).toHaveTextContent('cannot remove your own administrator rights')
})

it('offers the delete level for the default and for grants, and shows people with avatars', async () => {
  const ui = userEvent.setup()
  adminServer()
  renderWithApollo(<App />, '/admin/people')
  await screen.findByRole('heading', { name: 'People' })

  expect((await within(screen.getByRole('table')).findAllByText('B')).length).toBeGreaterThan(0) // Bob's initials (the avatar fallback appears right after mounting)
  await ui.click(screen.getByRole('tab', { name: /Access/ }))
  await ui.click(await screen.findByRole('combobox', { name: 'Level' }))

  expect(await screen.findByRole('option', { name: 'view, edit and delete permanently' })).toBeInTheDocument()
})

it('edits a local user in a dialog, prefilled, and offers it for local users only', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await admin.findByText('carol@example.com')
  expect(admin.queryByRole('button', { name: 'Edit Carol' })).not.toBeInTheDocument() // OIDC user: the provider owns the profile
  await ui.click(admin.getByRole('button', { name: 'Edit Bob' }))
  const dialog = await screen.findByRole('dialog', { name: 'Edit Bob' })
  expect(within(dialog).getByLabelText('E-mail')).toHaveValue('bob@example.com')
  await ui.clear(within(dialog).getByLabelText('E-mail'))
  await ui.type(within(dialog).getByLabelText('E-mail'), 'robert@example.com')
  await ui.clear(within(dialog).getByLabelText('Name'))
  await ui.type(within(dialog).getByLabelText('Name'), 'Robert')
  await ui.click(within(dialog).getByRole('button', { name: 'Save' }))

  expect(calls.UpdateUser).toEqual([{ input: { userId: 'u2', email: 'robert@example.com', displayName: 'Robert' } }])
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('offers setting a password only when the server allows it', async () => {
  const ui = userEvent.setup()
  const off = adminServer({ canSetUserPasswords: false })
  const first = renderWithApollo(<App />, '/admin/people')
  const admin = await panel()
  await admin.findByText('bob@example.com')
  expect(admin.queryByRole('button', { name: 'Set password for Bob' })).not.toBeInTheDocument()
  expect(off.SetUserPassword).toBeUndefined()
  first.unmount()

  server.resetHandlers()
  const calls = adminServer({ canSetUserPasswords: true })
  renderWithApollo(<App />, '/admin/people')
  const allowed = await panel()
  expect(allowed.queryByRole('button', { name: 'Set password for Carol' })).not.toBeInTheDocument() // OIDC user
  await ui.click(await allowed.findByRole('button', { name: 'Set password for Bob' }))
  const dialog = await screen.findByRole('dialog', { name: 'Set password for Bob' })
  await ui.type(within(dialog).getByLabelText('New password'), 'brand-new-pass-1')
  await ui.type(within(dialog).getByLabelText('Repeat the new password'), 'brand-new-pass-1')
  await ui.click(within(dialog).getByRole('button', { name: 'Set password' }))

  expect(calls.SetUserPassword).toEqual([{ userId: 'u2', newPassword: 'brand-new-pass-1', newPasswordConfirmation: 'brand-new-pass-1' }])
})

it("Set password: the server's raised minimum is said at the new password, with the hint's number raised (#321)", async () => {
  const ui = userEvent.setup()
  const calls = adminServer({ canSetUserPasswords: true })
  server.use(
    graphql.mutation('SetUserPassword', ({ variables }) => {
      ;(calls.SetUserPassword ??= []).push(variables)
      return HttpResponse.json(gqlError('Too short.', 'VALIDATION_FAILED', 'password.tooShort', { min: 18 }))
    }),
  )
  renderWithApollo(<App />, '/admin/people')
  await ui.click(await (await panel()).findByRole('button', { name: 'Set password for Bob' }))
  const dialog = await screen.findByRole('dialog', { name: 'Set password for Bob' })
  const password = within(dialog).getByLabelText('New password')
  await ui.type(password, 'brand-new-pass-1')
  await ui.type(within(dialog).getByLabelText('Repeat the new password'), 'brand-new-pass-1')
  await ui.click(within(dialog).getByRole('button', { name: 'Set password' }))

  await waitFor(() => expect(password).toHaveFocus())
  expect(password).toHaveAttribute('aria-invalid', 'true')
  expect(password).toHaveAccessibleDescription(/^At least 18 characters\. .*The password must be at least 18 characters long\./)
  expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  expect(calls.SetUserPassword).toHaveLength(1)
})

it('deletes a user and moves their data to another user', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  expect(await admin.findByText('bob@example.com')).toBeInTheDocument()
  expect(admin.queryByRole('button', { name: 'Delete Alice' })).not.toBeInTheDocument() // yourself
  await ui.click(admin.getByRole('button', { name: 'Delete Bob' }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete Bob?' })
  await choose(ui, 'Their data', 'Move to another user')
  const confirm = within(dialog).getByRole('button', { name: 'Delete user' })
  expect(confirm).toBeDisabled() // a target is needed
  await choose(ui, 'Move everything to', 'Carol')
  expect(screen.queryByRole('option', { name: 'Bob' })).not.toBeInTheDocument()
  await ui.click(confirm)

  expect(calls.DeleteUser).toEqual([{ input: { userId: 'u2', data: 'MOVE', moveToUserId: 'u3' } }])
})

it('deletes a user together with their data after a warning', async () => {
  const ui = userEvent.setup()
  const calls = adminServer()
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.click(await admin.findByRole('button', { name: 'Delete Bob' }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete Bob?' })
  await choose(ui, 'Their data', 'Delete permanently')
  expect(within(dialog).getByText(/deleted for good/)).toBeInTheDocument()
  await ui.click(within(dialog).getByRole('button', { name: 'Delete user' }))

  expect(calls.DeleteUser).toEqual([{ input: { userId: 'u2', data: 'PURGE', moveToUserId: null } }])
})

it('shows the server error inside the delete dialog when the user owns data and no choice was made', async () => {
  const ui = userEvent.setup()
  adminServer()
  server.use(
    graphql.mutation('DeleteUser', () =>
      HttpResponse.json(gqlError('This user owns data.', 'VALIDATION_FAILED', 'user.dataChoiceRequired')),
    ),
  )
  renderWithApollo(<App />, '/admin/people')
  const admin = await panel()

  await ui.click(await admin.findByRole('button', { name: 'Delete Bob' }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete Bob?' })
  await ui.click(within(dialog).getByRole('button', { name: 'Delete user' }))

  expect(await within(dialog).findByRole('alert')).toHaveTextContent('choose to move it to another user or to delete it')
})
