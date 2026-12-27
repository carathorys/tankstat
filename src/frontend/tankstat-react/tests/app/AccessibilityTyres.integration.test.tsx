import { screen, within } from '@testing-library/react'
import { HttpResponse } from 'msw'
import { expect, it } from 'vitest'
import { check, setup, setupAccessibilityTests } from '../support/accessibility.tsx'
import { findDateField, typeDate } from '../support/dates.ts'
import { graphql } from '../support/graphql.ts'
import { server } from '../support/server.ts'
import { brokenUpSummer, fakeTyres, tyreSummer, tyreWinter, tyreLogRow } from '../support/tyres.ts'

// A vehicle's tyres (#287): the tab, its dialogs and the tyre log's (#288).
setupAccessibilityTests()

const withTyres = (route: string) => {
  const opened = setup(route)
  server.use(
    ...fakeTyres([tyreSummer, tyreWinter], [{ id: 'e1', kind: 'STORAGE_FEE', setId: null, day: '2025-06-01', odometer: 133_000, note: 'Stored', expenseId: 'x1', amount: 9000, currency: 'HUF', category: 'Tyres' }], { r1: { odometer: 141_000 } }).handlers,
  )
  return opened
}

it('the Tyres tab and its swap dialog are labelled and free of violations', async () => {
  const { ui } = withTyres('/vehicles/v1?tab=tyres')
  await screen.findByRole('article', { name: 'Michelin Primacy 4' })
  await check(document.body)

  await ui.click(screen.getByRole('button', { name: 'Swap tyres' }))
  const swap = await screen.findByRole('dialog', { name: 'Swap tyres' })
  expect(within(swap).getByRole('radiogroup', { name: 'Where each tyre goes' })).toBeInTheDocument()
  await check(document.body)
})

it('the swap reminder: a status above the sets, its buttons naming the set, and the month in the add form (#292)', async () => {
  const { ui } = setup('/vehicles/v1?tab=tyres')
  server.use(...fakeTyres([tyreSummer, { ...tyreWinter, reminder: '2026-11-01' }]).handlers)
  const title = await screen.findByText('Time to fit the winter tyres')
  expect(title.closest('[role="status"]')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Not this season: Continental WinterContact' })).toBeInTheDocument()
  await check(document.body)

  await ui.click(screen.getByRole('button', { name: 'Add a tyre set' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add a tyre set' })
  expect(within(dialog).getByRole('combobox', { name: 'Remind me to fit them from' })).toHaveAccessibleDescription(/A row on the home page/)
  await check(dialog)
})

it('the timeline: its picture a focusable group of named buttons, the Show menu, the table, and its two dialogs (#332)', async () => {
  const { ui } = setup('/vehicles/v1?tab=tyres')
  // The winter set off on 1 March, the summer one on on the 28th: a gap, and after filling none a swap would have a handle.
  server.use(...fakeTyres([tyreSummer, { ...tyreWinter, installations: [{ ...tyreWinter.installations[0], until: '2026-03-01' }] }]).handlers)
  const card = (await screen.findByRole('heading', { name: 'Timeline' })).closest('section')!
  const tl = within(card)
  expect(tl.getByRole('group', { name: 'Timeline picture, scrolls sideways' })).toHaveAttribute('tabindex', '0')
  expect(tl.getByRole('table', { name: 'The timeline as a table' })).toBeInTheDocument()
  await ui.click(tl.getByRole('button', { name: 'Show' }))
  expect(tl.getByRole('radiogroup', { name: 'Range' })).toBeInTheDocument()
  expect(tl.getByRole('group', { name: 'Sets' })).toBeInTheDocument()
  await check(card)

  await ui.click(tl.getAllByRole('button', { name: /^No set recorded from .* Fill in$/ })[0])
  await check(await screen.findByRole('dialog', { name: 'Which set was on the car?' }))
})

it('the timeline’s Move the swap dialog is labelled, described and free of violations (#332)', async () => {
  const { ui } = withTyres('/vehicles/v1?tab=tyres')
  const card = (await screen.findByRole('heading', { name: 'Timeline' })).closest('section')!

  await ui.click(within(card).getAllByRole('button', { name: /Move the swap$/ })[0])
  const dialog = await screen.findByRole('dialog', { name: 'Move the swap' })
  expect(dialog).toHaveAccessibleDescription(/came off and .* went on that day/)
  await check(dialog)
  await ui.click(within(dialog).getByRole('button', { name: 'Cancel' }))

  // A bar's dialog: the period's edit, with the set it is of (#332, B).
  await ui.click(within(card).getAllByRole('button', { name: /^Continental WinterContact, on the car .* Edit$/ })[0])
  const period = await screen.findByRole('dialog', { name: 'Edit the period' })
  expect(within(period).getByRole('combobox', { name: 'Set' })).toBeInTheDocument()
  await check(period)
})

it('the add set, past swaps and history dialogs are labelled and free of violations', async () => {
  const { ui } = withTyres('/vehicles/v1?tab=tyres')
  await screen.findByRole('article', { name: 'Michelin Primacy 4' })

  await ui.click(screen.getByRole('button', { name: 'Add a tyre set' }))
  await screen.findByRole('dialog', { name: 'Add a tyre set' })
  await check(document.body)
  await ui.click(within(screen.getByRole('dialog', { name: 'Add a tyre set' })).getByRole('button', { name: 'Cancel' }))

  await ui.click(screen.getByRole('button', { name: 'Add past swaps' }))
  await screen.findByRole('dialog', { name: 'Add past swaps' })
  await check(document.body)
  await ui.click(within(screen.getByRole('dialog', { name: 'Add past swaps' })).getByRole('button', { name: 'Cancel' }))

  await ui.click(within(screen.getByRole('article', { name: 'Michelin Primacy 4' })).getByRole('button', { name: 'History' }))
  await screen.findByRole('dialog', { name: 'Michelin Primacy 4' })
  await check(document.body)

  await ui.click(within(screen.getByRole('dialog', { name: 'Michelin Primacy 4' })).getByRole('button', { name: 'Edit set' }))
  await screen.findByRole('dialog', { name: 'Edit tyre set' })
  await check(document.body)
})

it('the tyre log’s entry dialogs and the remove dialog are labelled and free of violations (#288)', async () => {
  const { ui } = withTyres('/vehicles/v1?tab=tyres')
  await screen.findByRole('article', { name: 'Michelin Primacy 4' })

  await ui.click(screen.getByRole('button', { name: 'Add entry' }))
  const add = await screen.findByRole('dialog', { name: 'Add entry' })
  expect(within(add).getByRole('combobox', { name: 'What was done' })).toBeInTheDocument()
  await check(document.body)
  await ui.click(within(add).getByRole('button', { name: 'Cancel' }))

  await ui.click(screen.getByRole('button', { name: tyreLogRow('Tyre swap', 'Michelin Primacy 4', 'Mar 28, 2026') }))
  const edit = await screen.findByRole('dialog', { name: 'Edit entry' })
  await check(document.body) // the kind and the set disabled, with why in their hints
  await ui.click(within(edit).getByRole('button', { name: 'Cancel' }))

  await ui.click(screen.getByRole('button', { name: 'Move to the trash: Storage fee, Jun 1, 2025' }))
  const confirm = await screen.findByRole('alertdialog', { name: 'Move to the trash?' })
  expect(within(confirm).getByRole('checkbox', { name: /^Also move its expense/ })).toBeChecked() // #288: the box, labelled
  await check(document.body)
})

it('a broken-up set\'s card, a tyre\'s dialog, the break-up and the corners of a change of positions are labelled and free of violations (#289)', async () => {
  const { ui } = setup('/vehicles/v1?tab=tyres')
  server.use(...fakeTyres([brokenUpSummer(['FRONT_LEFT', 'FRONT_RIGHT', 'REAR_LEFT', null]), tyreWinter]).handlers)
  const card = await screen.findByRole('article', { name: 'Michelin Primacy 4' })
  await check(document.body)

  await ui.click(within(card).getByRole('button', { name: /^Front left: tyre S1,/ }))
  const tyre = await screen.findByRole('dialog', { name: 'Tyre S1' })
  expect(within(tyre).getByRole('img', { name: /^Front .* rear / })).toBeInTheDocument()
  await check(tyre)
  await ui.click(within(tyre).getByRole('button', { name: 'Add a time on the car' }))
  await check(await screen.findByRole('dialog', { name: 'Add a time on the car' }))
  await ui.click(within(screen.getByRole('dialog', { name: 'Add a time on the car' })).getByRole('button', { name: 'Cancel' }))
  await ui.click(within(tyre).getByRole('button', { name: 'Close' }))

  await ui.click(within(card).getByRole('button', { name: 'Change positions' }))
  const positions = await screen.findByRole('dialog', { name: 'Change positions' })
  expect(within(positions).getByRole('status')).toHaveTextContent('Tap two tyres to exchange them.')
  await check(positions)
  await ui.click(within(positions).getByRole('button', { name: 'Cancel' }))

  await ui.click(within(screen.getByRole('article', { name: 'Continental WinterContact' })).getByRole('button', { name: 'History' }))
  const history = await screen.findByRole('dialog', { name: 'Continental WinterContact' })
  await ui.click(within(history).getByRole('button', { name: 'Track tyres one by one' }))
  await check(await screen.findByRole('dialog', { name: 'Track tyres one by one' }))
})

it('an entry for several tyres, the ask on save of a shared amount and a row’s bin are labelled and free of violations (#289)', async () => {
  const { ui } = setup('/vehicles/v1?tab=tyres')
  const line = (id: string, tyreId: string) => ({
    id, kind: 'PUNCTURE_REPAIRED', setId: 's1', day: '2026-09-20', odometer: 148_200, note: null, expenseId: 'x1', amount: 13_000, currency: 'HUF', tyreId, groupId: 'l3',
  })
  server.use(...fakeTyres([brokenUpSummer(), { ...tyreWinter }], [line('l3', 't3'), line('l4', 't4')]).handlers)

  await ui.click(await screen.findByRole('button', { name: 'Add entry' }))
  const add = await screen.findByRole('dialog', { name: 'Add entry' })
  await ui.click(within(add).getByRole('checkbox', { name: 'The whole set' }))
  await ui.click(within(add).getByRole('button', { name: 'S3, rear left tyre' }))
  await check(add) // the car picture's toggles
  await ui.click(within(add).getByRole('button', { name: 'Cancel' }))

  await ui.click(await screen.findByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3, S4') }))
  const edit = await screen.findByRole('dialog', { name: 'Edit entry' })
  await ui.click(within(edit).getByRole('checkbox', { name: 'Tyre S4' }))
  await ui.clear(within(edit).getByRole('textbox', { name: 'Paid' }))
  await ui.click(within(edit).getByRole('button', { name: 'Save' }))
  await check(await screen.findByRole('dialog', { name: 'The amount is shared' }))
  await ui.click(within(screen.getByRole('dialog', { name: 'The amount is shared' })).getByRole('button', { name: 'Cancel' }))
  await ui.click(within(edit).getByRole('button', { name: 'Cancel' }))

  await ui.click(screen.getByRole('button', { name: 'Move to the trash: Puncture repaired, Sep 20, 2026' }))
  await check(await screen.findByRole('alertdialog', { name: 'Move to the trash?' }))
})

it('the replace dialog and the retired tyres’ rows are labelled and free of violations (#289)', async () => {
  const { ui } = setup('/vehicles/v1?tab=tyres')
  const set = brokenUpSummer()
  server.use(...fakeTyres([{ ...set, tyres: [...set.tyres!, { id: 't0', label: 'S0', distance: 30_000, isRetired: true, retiredWhy: 'WORN', places: [] }] }, tyreWinter]).handlers)

  await ui.click(within(await screen.findByRole('article', { name: 'Michelin Primacy 4' })).getByRole('button', { name: 'History' }))
  await ui.click(within(await screen.findByRole('dialog', { name: 'Michelin Primacy 4' })).getByRole('button', { name: 'Replace tyres' }))
  const replace = await screen.findByRole('dialog', { name: 'Replace tyres' })
  await ui.click(within(replace).getByRole('button', { name: 'S2, front right tyre' }))
  await check(replace) // the new tyre's fields
  await ui.click(within(replace).getByRole('button', { name: 'Cancel' }))
  await ui.click(within(screen.getByRole('dialog', { name: 'Michelin Primacy 4' })).getByRole('button', { name: 'Cancel' }))

  expect(await screen.findByRole('button', { name: /^Retired tyre S0, Michelin Primacy 4 · / })).toBeInTheDocument()
  await check(document.body)
})

it("the estimate of a used set's rough figure: the off button says why, the months are a labelled group, the result is a status (#291)", async () => {
  const { ui } = withTyres('/vehicles/v1?tab=tyres')
  server.use(
    graphql.query('TyreRoughEstimate', () =>
      HttpResponse.json({
        data: { tyreRoughEstimate: { __typename: 'TyreRoughEstimate', distance: 24_100, from: '2024-06-01', notCovered: [{ __typename: 'DayRange', from: '2023-04-01', until: '2023-10-31' }], leftOutDays: 14, readings: true } },
      }),
    ),
  )
  await screen.findByRole('article', { name: 'Michelin Primacy 4' })
  await ui.click(screen.getByRole('button', { name: 'Add a tyre set' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add a tyre set' })
  expect(within(dialog).getByRole('button', { name: 'Estimate from the fuel log' })).toHaveAccessibleDescription('Fill in In use since first.')

  await typeDate(ui, await findDateField(/In use since/, dialog), '2023-03-25')
  await ui.click(within(dialog).getByRole('button', { name: 'Estimate from the fuel log' }))
  const months = within(dialog).getByRole('group', { name: 'Usual months' })
  expect(within(months).getAllByRole('checkbox')).toHaveLength(12)
  expect(within(months).getByRole('checkbox', { name: 'April' })).toBeChecked() // the long name, the short one only seen
  expect((await within(dialog).findByText(/^≈ 24,100 km/)).closest('[role="status"]')).not.toBeNull() // said when it arrives
  await check(document.body)
})

