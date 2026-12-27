import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { graphql } from '../support/graphql.ts'
import { afterAll, afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import { axe } from 'vitest-axe'
import App from '../../src/App.tsx'
import { APP_VERSION } from '../../src/appVersion.ts'
import en from '../../src/i18n/locales/en.json'
import { navigation } from '../../src/navigation.ts'
import { connectivity } from '../../src/offline/connectivity.ts'
import { deviceData } from '../../src/offline/deviceData.ts'
import { outbox } from '../../src/offline/outbox.ts'
import { answered, server } from '../support/server.ts'
import {
  adminSession,
  authWarning,
  fakeVehicle,
  fakeVehicleBackend,
  healthHandler,
  renderWithApollo,
  sessionHandler,
  silenceConsoleError,
  stubViewport,
  user,
} from '../support/mocks.tsx'

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllGlobals()
})
afterAll(() => server.close())

const withBackend = (vehicles = [fakeVehicle()]) => fakeVehicleBackend(vehicles).handlers

it('without authentication shows the warning, the top bar, the data, the app version and the API status', async () => {
  server.use(sessionHandler('NONE', () => null, [authWarning]), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/vehicles')

  await screen.findByText(en.notices.AUTH_DISABLED)
  expect(screen.getByRole('banner')).toHaveTextContent('Tankstat')
  await screen.findByText('Octavia')
  const footer = screen.getByRole('contentinfo')
  expect(within(footer).getByText(`App v${APP_VERSION}`)).toBeInTheDocument()
  await within(footer).findByText('Healthy')
  expect(footer).toHaveTextContent('API: Healthy (v1.2.3)')
  expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument()
})

it('the start page is the welcome screen with a card per vehicle', async () => {
  server.use(sessionHandler('NONE', () => null), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/')

  await screen.findByRole('heading', { name: 'Your vehicles' })
  expect(await screen.findByRole('link', { name: 'Open Octavia' })).toHaveAttribute('href', '/vehicles/v1')
})

it('shows a message for unknown pages', async () => {
  server.use(sessionHandler('NONE', () => null), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/nope')

  await screen.findByText('This page does not exist.')
})

it('says in the footer when the API is down, with a way to try again, and says why in the console', async () => {
  const consoleError = silenceConsoleError()
  server.use(
    sessionHandler('NONE', () => null),
    graphql.query('Health', () => new HttpResponse(null, { status: 500 })),
    ...withBackend(),
  )
  renderWithApollo(<App />, '/vehicles')

  const footer = await screen.findByRole('contentinfo')
  expect(await within(footer).findByText('The server cannot be reached')).toBeInTheDocument()
  expect(within(footer).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(within(footer).getByText(`App v${APP_VERSION}`)).toBeInTheDocument() // the app's own version needs no server
  expect(footer).not.toHaveTextContent('API:')
  expect(consoleError).toHaveBeenCalledWith('GraphQL Health could not be completed', expect.anything())
})

it('offline the footer keeps the app version and says the device is offline instead of the API status', async () => {
  server.use(sessionHandler('NONE', () => null), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/vehicles')
  const footer = await screen.findByRole('contentinfo')
  await within(footer).findByText('Healthy')
  await screen.findByText('Octavia') // the page's own query answered too: an answer after the cut would bring the server back

  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  onTestFinished(() => onLine.mockRestore())
  await answered()
  act(() => connectivity.failed())

  // Asked afresh each time: the footer draws its offline line again as the status settles, so a node found once may be replaced.
  await waitFor(() => expect(within(footer).getByText('You are offline')).toBeInTheDocument())
  expect(within(footer).getByText(`App v${APP_VERSION}`)).toBeInTheDocument()
  expect(within(footer).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(footer).not.toHaveTextContent('API:')
  expect(within(footer).queryByText('Healthy')).not.toBeInTheDocument()
})

it('in OIDC mode an anonymous visitor is sent to the identity provider and sees no menu and no data meanwhile', async () => {
  const replace = vi.spyOn(navigation, 'replace').mockImplementation(() => undefined)
  onTestFinished(() => replace.mockRestore())
  server.use(sessionHandler('OIDC', () => null), healthHandler)
  renderWithApollo(<App />, '/vehicles')

  expect(await screen.findByRole('link', { name: 'Continue to sign in' })).toHaveAttribute('href', '/auth/oidc/login?returnUrl=%2Fvehicles')
  expect(screen.getByText('Taking you to your identity provider…')).toBeInTheDocument()
  expect(replace).toHaveBeenCalledWith('/auth/oidc/login?returnUrl=%2Fvehicles')
  expect(screen.queryByRole('button', { name: /menu/i })).not.toBeInTheDocument()
  expect(screen.queryByText('Vehicles')).not.toBeInTheDocument()
})

it('a reset link in the URL opens the set-password screen (standalone, signed out)', async () => {
  server.use(sessionHandler('STANDALONE', () => null), healthHandler)
  renderWithApollo(<App />, '/?resetToken=abc.def')

  await screen.findByRole('heading', { name: 'Set your password' })
})

it('only administrators can open the administration page', async () => {
  server.use(sessionHandler('STANDALONE', () => user()), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/admin')

  await screen.findByRole('heading', { name: 'Your vehicles' }) // bounced back to the home page
  expect(screen.queryByRole('region', { name: 'Administration' })).not.toBeInTheDocument()
})

const navLinks = () => within(screen.getByRole('navigation', { name: 'Main navigation' })).getAllByRole('link').map((l) => l.textContent)

it('the navigation names the page Import and export once exporting is the person\'s, Import otherwise (#341)', async () => {
  stubViewport('desktop')
  server.use(adminSession(), healthHandler, ...withBackend(), graphql.query('CanExport', () => HttpResponse.json({ data: { canExport: true } })))
  renderWithApollo(<App />, '/vehicles')
  await screen.findByRole('heading', { name: 'Vehicles' })
  await waitFor(() => expect(navLinks()).toContain('Import and export'))
  expect(navLinks()).not.toContain('Import')
})

it('on a desktop the navigation is docked and open by default, and its links navigate', async () => {
  const ui = userEvent.setup()
  stubViewport('desktop')
  server.use(adminSession(), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/vehicles')
  await screen.findByRole('heading', { name: 'Vehicles' })

  expect(screen.getByRole('button', { name: 'Hide menu' })).toHaveAttribute('aria-expanded', 'true')
  await ui.click(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Trash' }))

  await screen.findByRole('heading', { name: 'Trash' })
  expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Trash' })).toHaveAttribute('aria-current', 'page')
})

it('hiding the docked menu is remembered in this browser, and it stays hidden', async () => {
  const ui = userEvent.setup()
  stubViewport('desktop')
  server.use(adminSession(), healthHandler, ...withBackend())
  const first = renderWithApollo(<App />, '/vehicles')
  await screen.findByRole('heading', { name: 'Vehicles' })

  await ui.click(screen.getByRole('button', { name: 'Hide menu' }))

  expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
  expect(window.localStorage.getItem('tankstat.nav.open')).toBe('false')
  first.unmount()

  renderWithApollo(<App />, '/vehicles') // a later visit
  await screen.findByRole('heading', { name: 'Vehicles' })
  expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
  await ui.click(screen.getByRole('button', { name: 'Show menu' }))
  expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
  expect(window.localStorage.getItem('tankstat.nav.open')).toBe('true')
})

it('on a phone the menu is a closed overlay that opens from the button and closes after choosing a page', async () => {
  const ui = userEvent.setup()
  stubViewport('phone')
  server.use(adminSession(), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/vehicles')
  await screen.findByRole('heading', { name: 'Vehicles' })
  expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()

  await ui.click(screen.getByRole('button', { name: 'Show menu' }))
  await ui.click(await screen.findByRole('link', { name: 'Trash' }))

  await screen.findByRole('heading', { name: 'Trash' })
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument())
  expect(window.localStorage.getItem('tankstat.nav.open')).toBeNull() // the phone drawer is never remembered
})

it('on a phone the top bar fits: badges shrink to their icons and the colour mode and language menus are in the drawer', async () => {
  const ui = userEvent.setup()
  stubViewport('phone')
  server.use(adminSession(), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/')
  await screen.findByText('Octavia')
  await deviceData.settled()
  await outbox.enqueue({ id: 'c1', entity: 'refuelings', action: 'trash', vehicleId: 'v1', targetId: 'r1', expectedVersion: 1 })
  await answered()
  act(() => connectivity.failed())

  const bar = screen.getByRole('banner')
  const pending = await within(bar).findByRole('link', { name: '1 change waiting to sync' }) // the whole sentence, for screen readers
  expect(pending).toHaveTextContent(/^1$/) // only the number shows
  expect(within(bar).getByText('Offline')).toBeInTheDocument() // there for screen readers, only the icon shows
  expect(within(bar).queryByText('admin')).not.toBeInTheDocument()
  expect(within(bar).queryByRole('button', { name: 'Appearance' })).not.toBeInTheDocument()
  expect((await axe(bar, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([])

  await ui.click(within(bar).getByRole('button', { name: 'Show menu' }))
  const drawer = await screen.findByRole('dialog')
  expect(within(drawer).getByRole('button', { name: 'Appearance' })).toBeInTheDocument()
  expect(within(drawer).getByRole('button', { name: 'Language and formats' })).toBeInTheDocument()
})

it('on a desktop the top bar keeps every badge in words, and the menus', async () => {
  stubViewport('desktop')
  server.use(adminSession(), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/')
  await screen.findByText('Octavia')
  await deviceData.settled()
  await outbox.enqueue({ id: 'c1', entity: 'refuelings', action: 'trash', vehicleId: 'v1', targetId: 'r1', expectedVersion: 1 })
  await answered()
  act(() => connectivity.failed())

  const bar = screen.getByRole('banner')
  expect(await within(bar).findByRole('link', { name: '1 change waiting to sync' })).toHaveTextContent('1 change waiting to sync')
  expect(within(bar).getByText('admin')).toBeVisible()
  expect(within(bar).getByRole('button', { name: 'Appearance' })).toBeInTheDocument()
})

it('has a skip link, the landmarks and a labelled navigation', async () => {
  stubViewport('desktop')
  server.use(adminSession(), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/vehicles')
  await screen.findByRole('heading', { name: 'Vehicles' })

  expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main')
  expect(screen.getByRole('banner')).toBeInTheDocument()
  expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  expect(screen.getByRole('contentinfo')).toBeInTheDocument()
})

it('menu entries follow the user: no account/admin without a user, admin entry only for administrators', async () => {
  stubViewport('desktop')
  server.use(sessionHandler('NONE', () => null), healthHandler, ...withBackend())
  const none = renderWithApollo(<App />, '/')
  await screen.findByRole('heading', { name: 'Your vehicles' })
  // The administration is for administrators; with sign-in off its group holds the Backups page alone (#349).
  expect(navLinks()).toEqual(['Home', 'Import', 'Notifications', 'Trash', 'Backups'])
  expect(within(screen.getByRole('group', { name: 'Administration' })).getAllByRole('link').map((l) => l.textContent)).toEqual(['Backups'])
  none.unmount()

  server.use(sessionHandler('STANDALONE', () => user({ isAdmin: true })))
  renderWithApollo(<App />, '/vehicles')
  await screen.findByText('admin')
  expect(navLinks()).toEqual(['Home', 'Import', 'Notifications', 'Trash', 'Account', 'Overview', 'People', 'Vehicles', 'Server settings', 'Backups'])
  // The administrators' entries are a group of their own, under its heading.
  expect(within(screen.getByRole('group', { name: 'Administration' })).getAllByRole('link').map((l) => l.textContent)).toEqual(['Overview', 'People', 'Vehicles', 'Server settings', 'Backups'])
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
})

it('with sign-in off the Backups page opens, and the other administration pages lead home (#349)', async () => {
  stubViewport('desktop')
  server.use(sessionHandler('NONE', () => null), healthHandler, ...withBackend(), graphql.query('Backups', () => HttpResponse.json({ errors: [{ message: 'Not here.' }] })))
  const backups = renderWithApollo(<App />, '/admin/backups')
  expect(await screen.findByRole('heading', { name: 'Backups' })).toBeInTheDocument()
  backups.unmount()
  const cars = renderWithApollo(<App />, '/admin/backups/restore')
  expect(await screen.findByRole('heading', { name: 'Restore cars' })).toBeInTheDocument()
  cars.unmount()
  for (const page of ['/admin', '/admin/people', '/admin/vehicles', '/admin/settings']) {
    const other = renderWithApollo(<App />, page)
    await screen.findByRole('heading', { name: 'Your vehicles' })
    other.unmount()
  }
})

it('regular users get no administration entry; behind a proxy there is no sign out', async () => {
  stubViewport('desktop')
  server.use(sessionHandler('PROXY_HEADER', () => user()), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/vehicles') // not allowed for them: back to the home page
  await screen.findByRole('heading', { name: 'Your vehicles' })

  expect(navLinks()).toEqual(['Home', 'Import', 'Notifications', 'Trash', 'Account'])
  expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
})

it('the account page shows who is signed in', async () => {
  server.use(sessionHandler('OIDC', () => user({ isAdmin: true })), healthHandler, ...withBackend())
  renderWithApollo(<App />, '/account')

  await screen.findByRole('heading', { name: 'Account' })
  expect(screen.getByText(/alice@example\.com/)).toBeInTheDocument()
  expect(screen.getByText(/managed by your identity provider/)).toBeInTheDocument()
})
