import { type Locator, type Page } from '@playwright/test'
import { expect, test } from './support/test.ts'
import { addDueRecurring, addExpense, addVehicle, graphql, logRefueling, openVehicle, pageLoaded, signInAsNewUser, tyreLogRow } from './support/app.ts'
import { expectSoundLayout } from './support/layout.ts'

// A vehicle's tyres (#287): sets added, swapped with their pairs, a past swap from papers, a swap moved to the trash and back from the Trash
// page; the tyre log's lines (#288): one added, a swap moved by its line's day, one moved to the trash. Every test signs in as a user of its own.

test.beforeEach(async ({ page }) => {
  await signInAsNewUser(page)
})

/** Types a day into a date field (the MUI X field's sections in the order the language shows them). */
async function typeDate(page: Page, field: Locator, iso: string) {
  const [year, month, day] = iso.split('-')
  const sections = field.getByRole('spinbutton')
  await expect(sections.first()).toBeVisible() // the picker comes in a chunk of its own
  const digits: string[] = []
  for (let i = 0; i < (await sections.count()); i++) {
    const label = ((await sections.nth(i).getAttribute('aria-label')) ?? '').toLowerCase()
    digits.push(label.includes('year') ? year : label.includes('month') ? month : day)
  }
  await sections.first().click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.keyboard.type(digits.join(''))
}

const dateField = (dialog: Locator, name: RegExp) => dialog.getByRole('group', { name })

test('adds two sets, swaps with the pairs, enters a past swap, and brings a trashed installation back from the trash', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: '2026-01-15', odometer: 1000 })
  await logRefueling(page, vehicle.id, { date: '2026-06-01', odometer: 6000 })
  await openVehicle(page, vehicle.id, 'tyres')
  await expect(page.getByRole('tab', { name: 'Tyres', selected: true })).toBeVisible()

  // The set on the car, used: in use since a day long ago, with a rough figure.
  await page.getByRole('button', { name: 'Add the tyres on the car' }).click()
  const first = page.getByRole('dialog', { name: 'Add a tyre set' })
  await first.getByLabel(/^Name/).fill('Michelin Primacy 4')
  await typeDate(page, dateField(first, /In use since/), '2023-03-25')
  await first.getByLabel(/^Driven so far/).fill('30000')
  await expectSoundLayout(page)
  await first.getByRole('button', { name: 'Save set' }).click()
  await expect(first).toBeHidden()
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer).toContainText('On since')

  // The winter set, in storage.
  await page.getByRole('button', { name: 'Add a tyre set' }).click()
  const second = page.getByRole('dialog', { name: 'Add a tyre set' })
  await second.getByLabel(/^Name/).fill('Continental WinterContact')
  await second.getByRole('radio', { name: 'Winter' }).locator('xpath=..').click() // the segment, its radio hidden inside it
  await expect(second.getByRole('radio', { name: 'In storage' })).toBeChecked()
  await typeDate(page, dateField(second, /In use since/), '2022-11-19')
  await second.getByRole('button', { name: 'Save set' }).click()
  await expect(second).toBeHidden()

  // The swap: the winter set on, its pairs recorded from now on.
  await summer.getByRole('button', { name: 'Swap tyres' }).click()
  const swap = page.getByRole('dialog', { name: 'Swap tyres' })
  await expect(swap.getByText(/Optional\. The car's reading that day|Optional\. Left empty/)).toBeVisible()
  await swap.getByRole('radio', { name: 'Pair 2 at the front' }).locator('xpath=..').click()
  await expectSoundLayout(page)
  await swap.getByRole('button', { name: 'Swap tyres' }).click()
  // The summer set went on today when it was added: a second swap today replaces that one, after asking once (#287 Q2).
  await expect(swap.getByText(/This replaces the swap of .* \(Michelin Primacy 4 went on\)/)).toBeVisible()
  await swap.getByRole('button', { name: 'Replace the swap' }).click()
  await expect(swap).toBeHidden()
  const winter = page.getByRole('article', { name: 'Continental WinterContact' })
  await expect(winter).toContainText('pair 2 at the front')
  await expect(page.getByRole('heading', { name: 'On the car' }).locator('..').getByRole('article', { name: 'Continental WinterContact' })).toBeVisible()

  // A swap from papers: the summer set went on on 20 January, no reading.
  await page.getByRole('button', { name: 'Add past swaps' }).click()
  const past = page.getByRole('dialog', { name: 'Add past swaps' })
  await typeDate(page, dateField(past, /^Day/), '2026-01-20')
  await past.getByRole('combobox', { name: 'Goes on' }).click()
  await page.getByRole('option', { name: /Michelin Primacy 4/ }).click()
  await expectSoundLayout(page)
  await past.getByRole('button', { name: 'Save swaps' }).click()
  await expect(past).toBeHidden()

  // Its history: the installation from 20 January moved to the trash.
  await summer.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Michelin Primacy 4' })
  const installation = history.getByRole('listitem').filter({ hasText: /Jan 20, 2026/ })
  await expect(installation).toBeVisible()
  await expectSoundLayout(page)
  await installation.getByRole('button', { name: /^Move to the trash: Tyre swap/ }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Move to the trash?' })
  await expect(confirm).toContainText('This removes the swap: Michelin Primacy 4 on the car from Jan 20, 2026')
  await confirm.getByRole('button', { name: 'Move to the trash' }).click()
  await expect(installation).toBeHidden()
  await history.getByRole('button', { name: 'Cancel' }).click()
  await expectSoundLayout(page) // the tab itself, with seven tabs on a phone

  // The Trash page's Tyres tab brings it back.
  await page.goto('/trash?tab=tyres')
  await pageLoaded(page)
  // Two swap lines of the set, each with its installation: the one the swap replaced, and the one from 20 January, trashed last: the first,
  // newest first (a phone hides the column with its days).
  const row = page.getByRole('row').filter({ hasText: 'Tyre swap: Michelin Primacy 4' }).first()
  await expect(row).toBeVisible()
  await expectSoundLayout(page)
  await expect(page.getByRole('row').filter({ hasText: 'Tyre swap: Michelin Primacy 4' })).toHaveCount(2)
  await row.getByRole('button', { name: 'Restore Tyre swap: Michelin Primacy 4' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Tyre swap: Michelin Primacy 4' })).toHaveCount(1)
  await openVehicle(page, vehicle.id, 'tyres')
  await page.getByRole('article', { name: 'Michelin Primacy 4' }).getByRole('button', { name: 'History' }).click()
  const back = page.getByRole('dialog', { name: 'Michelin Primacy 4' })
  await expect(back.getByRole('listitem').filter({ hasText: /Jan 20, 2026/ })).toBeVisible()

  // The set's own details corrected from its history: its size.
  await back.getByRole('button', { name: 'Edit set' }).click()
  const details = page.getByRole('dialog', { name: 'Edit tyre set' })
  await details.getByLabel('Size').fill('205/55 R16 91V')
  await expectSoundLayout(page)
  await details.getByRole('button', { name: 'Save changes' }).click()
  await expect(details).toBeHidden()
  await back.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('article', { name: 'Michelin Primacy 4' })).toContainText('205/55 R16 91V')
})

test('adds a line to the tyre log, moves a swap by its line’s day, and moves a line to the trash and back (#288)', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: '2026-01-15', odometer: 1000 })
  await logRefueling(page, vehicle.id, { date: '2026-06-01', odometer: 6000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { sets { set { id name } } } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: '2023-03-25', fitted: true, day: '2026-01-15' } })
  const added = await graphql<{ addTyreSet: { sets: { set: { id: string; name: string } }[] } }>(page, addSet, {
    i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: '2022-11-19', fitted: false, day: '2026-01-15' },
  })
  const winterId = added.addTyreSet.sets.find((s) => s.set.name === 'Continental WinterContact')!.set.id
  await graphql(page, 'mutation($i: SwapTyresInput!) { swapTyres(input: $i) { vehicleId } }', { i: { vehicleId: vehicle.id, setId: winterId, day: '2026-05-01' } })
  await openVehicle(page, vehicle.id, 'tyres')
  const log = page.getByRole('region', { name: 'Tyre log' })
  await expect(log.getByRole('button', { name: tyreLogRow('Tyre swap', 'Continental WinterContact', 'May 1, 2026') })).toBeVisible()
  await expectSoundLayout(page) // the tab with the log's lines

  // A wheel balancing for the set on the car, with a note.
  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add entry' })
  await add.getByRole('combobox', { name: 'What was done' }).click()
  await page.getByRole('option', { name: 'Wheel balancing' }).click()
  await expect(add.getByRole('combobox', { name: 'Set' })).toContainText('Continental WinterContact')
  await typeDate(page, dateField(add, /^Day/), '2026-05-10')
  await add.getByLabel(/^Note/).fill('Front pair')
  await expectSoundLayout(page)
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()
  const balancing = log.getByRole('button', { name: tyreLogRow('Wheel balancing', 'Continental WinterContact', 'May 10, 2026') })
  await expect(balancing).toContainText('Front pair')

  // The swap's line on another day: the swap moves with it, its kind and set locked.
  await log.getByRole('button', { name: tyreLogRow('Tyre swap', 'Continental WinterContact', 'May 1, 2026') }).click()
  const edit = page.getByRole('dialog', { name: 'Edit entry' })
  await expect(edit.getByRole('combobox', { name: 'Set' })).toHaveAttribute('aria-disabled', 'true')
  await expect(edit.getByText('Changing the day moves the swap: the set is on the car from that day.')).toBeVisible()
  await typeDate(page, dateField(edit, /^Day/), '2026-05-03')
  await expectSoundLayout(page)
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await expect(log.getByRole('button', { name: tyreLogRow('Tyre swap', 'Continental WinterContact', 'May 3, 2026') })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Continental WinterContact' })).toContainText(/On since May 3, 2026/)

  // The balancing to the trash, after asking, and back from the Trash page.
  await log.getByRole('button', { name: 'Move to the trash: Wheel balancing, May 10, 2026' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Move to the trash?' })
  await expect(confirm).toContainText('It can be restored from the trash.')
  await expectSoundLayout(page)
  await confirm.getByRole('button', { name: 'Move to the trash' }).click()
  await expect(balancing).toBeHidden()
  await page.goto('/trash?tab=tyres')
  await pageLoaded(page)
  const row = page.getByRole('row').filter({ hasText: 'Wheel balancing: Continental WinterContact' })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Restore Wheel balancing: Continental WinterContact' }).click()
  await expect(row).toBeHidden()
  await openVehicle(page, vehicle.id, 'tyres')
  await expect(page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Wheel balancing', 'Continental WinterContact', 'May 10, 2026') })).toBeVisible()
})

test('a repair with an amount is an expense on the Expenses tab: its day changed there moves the line, and the two go to the trash and come back together (#288)', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: '2026-01-15', odometer: 1000 })
  await logRefueling(page, vehicle.id, { date: '2026-06-01', odometer: 6000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: '2023-03-25', fitted: true, day: '2026-01-15' } })
  await openVehicle(page, vehicle.id, 'tyres')

  // A puncture repaired for the set on the car, with what it cost.
  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add entry' })
  await typeDate(page, dateField(add, /^Day/), '2026-05-10')
  await add.getByLabel(/^Paid/).fill('25000')
  await expect(add.getByLabel(/^Category/)).toHaveValue('Tyres')
  await expectSoundLayout(page)
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()
  const log = page.getByRole('region', { name: 'Tyre log' })
  await expect(log.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4', 'May 10, 2026') })).toContainText('25,000')
  await expectSoundLayout(page)
  // What the set cost and its repairs, and the Spent on tyres block (#288).
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer.getByText('Spent').locator('xpath=following-sibling::*[1]')).toContainText('25,000')
  await expect(summer.getByText('Repairs').locator('xpath=following-sibling::*[1]')).toHaveText('1')
  await expect(page.getByRole('heading', { name: 'Spent on tyres' })).toBeVisible()

  // On the Expenses tab: an ordinary expense with the chip; its date changed there moves the line.
  await page.getByRole('tab', { name: 'Expenses' }).click()
  const row = page.getByRole('row').filter({ hasText: 'Puncture repaired: Michelin Primacy 4' })
  await expect(row).toContainText('Tyre log')
  await row.getByRole('button', { name: /^Edit the expense/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit expense' })
  await expect(edit.getByText(/The date and the odometer are the same there/)).toBeVisible()
  await expectSoundLayout(page)
  await typeDate(page, dateField(edit, /^Date/), '2026-05-12')
  await edit.getByRole('button', { name: /^Save/ }).click()
  await expect(edit).toBeHidden()
  await page.getByRole('tab', { name: 'Tyres' }).click()
  const moved = page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4', 'May 12, 2026') })
  await expect(moved).toBeVisible()

  // To the trash with its expense (the box ticked), and back from the Trash page together.
  await page.getByRole('button', { name: 'Move to the trash: Puncture repaired, May 12, 2026' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Move to the trash?' })
  await expect(confirm.getByRole('checkbox', { name: /^Also move its expense/ })).toBeChecked()
  await expectSoundLayout(page)
  await confirm.getByRole('button', { name: 'Move to the trash' }).click()
  await expect(moved).toBeHidden()
  await page.goto('/trash?tab=tyres')
  await pageLoaded(page)
  const trashed = page.getByRole('row').filter({ hasText: 'Puncture repaired: Michelin Primacy 4' })
  await trashed.getByRole('button', { name: /^Restore/ }).click()
  await expect(page.getByText('Restored, with its expense.')).toBeVisible()
  await openVehicle(page, vehicle.id, 'expenses')
  await expect(page.getByRole('row').filter({ hasText: 'Puncture repaired: Michelin Primacy 4' })).toBeVisible()
})

test('a swap with a fee keeps it on its line, and the line’s new day moves the swap and the expense with it (#288)', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: '2026-01-15', odometer: 1000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: '2023-03-25', fitted: true, day: '2026-01-15' } })
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: '2022-11-19', fitted: false, day: '2026-01-15' } })
  await openVehicle(page, vehicle.id, 'tyres')

  await page.getByRole('article', { name: 'Michelin Primacy 4' }).getByRole('button', { name: 'Swap tyres' }).click()
  const swap = page.getByRole('dialog', { name: 'Swap tyres' })
  await typeDate(page, dateField(swap, /^Day/), '2026-05-01')
  await swap.getByLabel(/^Paid for the swap/).fill('8000')
  await expectSoundLayout(page)
  await swap.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(swap).toBeHidden()
  const log = page.getByRole('region', { name: 'Tyre log' })
  const swapped = log.getByRole('button', { name: tyreLogRow('Tyre swap', 'Continental WinterContact', 'May 1, 2026') })
  await expect(swapped).toContainText('8,000')
  await swapped.click()
  const edit = page.getByRole('dialog', { name: 'Edit entry' })
  await expect(edit.getByText(/Its expense and its reading move with it\./)).toBeVisible()
  await typeDate(page, dateField(edit, /^Day/), '2026-05-04')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await expect(log.getByRole('button', { name: tyreLogRow('Tyre swap', 'Continental WinterContact', 'May 4, 2026') })).toContainText('8,000')
  await expect(page.getByRole('article', { name: 'Continental WinterContact' })).toContainText(/On since May 4, 2026/)

  await page.getByRole('tab', { name: 'Expenses' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Tyre swap: Continental WinterContact' })).toContainText(/5\/4\/2026|May 4, 2026|2026-05-04/)
})

test('breaks a set up in its History, shows its tyres at their corners, and swaps it back on placing each tyre (#289)', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: '2026-01-15', odometer: 1000 })
  await openVehicle(page, vehicle.id, 'tyres')
  await page.getByRole('button', { name: 'Add the tyres on the car' }).click()
  const add = page.getByRole('dialog', { name: 'Add a tyre set' })
  await add.getByLabel(/^Name/).fill('Michelin Primacy 4')
  await typeDate(page, dateField(add, /In use since/), '2023-03-25')
  await add.getByRole('button', { name: 'Save set' }).click()
  await expect(add).toBeHidden()
  await page.getByRole('button', { name: 'Add a tyre set' }).click()
  const winterAdd = page.getByRole('dialog', { name: 'Add a tyre set' })
  await winterAdd.getByLabel(/^Name/).fill('Continental WinterContact')
  await winterAdd.getByRole('radio', { name: 'Winter' }).locator('xpath=..').click()
  await typeDate(page, dateField(winterAdd, /In use since/), '2022-11-19')
  await winterAdd.getByRole('button', { name: 'Save set' }).click()
  await expect(winterAdd).toBeHidden()

  // The summer set has been on since March (its first day moved back in its History), so later swaps go in on other days.
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await summer.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Michelin Primacy 4' })
  await history.getByRole('button', { name: 'Edit' }).first().click()
  const installation = page.getByRole('dialog', { name: 'Edit the period' })
  await typeDate(page, dateField(installation, /First day on the car/), '2026-03-01')
  await installation.getByRole('button', { name: 'Save' }).click()
  await expect(installation).toBeHidden()

  // Track tyres one by one, from the set's History: the S labels suggested, each tyre at its corner.
  await history.getByRole('button', { name: 'Track tyres one by one' }).click()
  const breakUp = page.getByRole('dialog', { name: 'Track tyres one by one' })
  await expect(breakUp.getByLabel(/^Label/).first()).toHaveValue('S1')
  // S4: not sure where it is (decision 50: a tyre without a corner).
  await breakUp.getByRole('combobox', { name: 'Where it is now' }).nth(3).click()
  await page.getByRole('option', { name: 'Not sure' }).click()
  await expectSoundLayout(page)
  await breakUp.getByRole('button', { name: 'Track one by one' }).click()
  await expect(breakUp).toBeHidden()
  await expect(history).toContainText('Tracked tyre by tyre since')
  await history.getByRole('button', { name: 'Cancel' }).click()
  await expect(summer).toContainText('Tracked tyre by tyre · 4 of 4 on the car since')
  for (const [corner, label] of [['Front left', 'S1'], ['Front right', 'S2'], ['Rear left', 'S3']])
    await expect(summer.getByRole('button', { name: new RegExp(`^${corner}: tyre ${label},`) })).toBeVisible()
  await expect(summer.getByRole('button', { name: /^S4.*corner not recorded/ })).toBeVisible() // a row under the picture
  await expectSoundLayout(page)

  // A tyre's own dialog.
  await summer.getByRole('button', { name: /^Rear left: tyre S3,/ }).click()
  const tyre = page.getByRole('dialog', { name: 'Tyre S3' })
  await expect(tyre).toContainText('On the car, rear left')
  await expectSoundLayout(page)
  await tyre.getByRole('button', { name: 'Close' }).click()

  // The winter set on in June, then the summer set back on today, S1 and S3 exchanged.
  await summer.getByRole('button', { name: 'Swap tyres' }).click()
  const off = page.getByRole('dialog', { name: 'Swap tyres' })
  await typeDate(page, dateField(off, /^Day/), '2026-06-01')
  await off.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(off).toBeHidden()
  await expect(summer).toContainText('Tracked tyre by tyre · in storage')
  await summer.getByRole('button', { name: 'Swap to this set' }).click()
  const on = page.getByRole('dialog', { name: 'Swap tyres' })
  const where = on.getByRole('group', { name: 'Where each tyre goes' })
  await expect(where.getByRole('radio', { name: 'Same as last time' })).toBeChecked()
  await where.getByRole('button', { name: 'S1, front left tyre' }).click()
  await expect(where.getByRole('status')).toHaveText('Tyre S1 is picked. Tap an empty corner, or the tyre it changes places with.') // S4's corner is empty
  await where.getByRole('button', { name: 'S3, rear left tyre' }).click()
  await expect(where.getByRole('button', { name: 'S1, rear left tyre' })).toBeVisible()
  // S4 has no corner: a chip under the picture, tapped, then the empty corner.
  await where.getByRole('button', { name: 'Tyre S4, corner not recorded' }).click()
  await expectSoundLayout(page) // the chip 44 px to a finger on a phone
  await where.getByRole('button', { name: 'Put S4 here: rear right' }).click()
  await expectSoundLayout(page)
  await on.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(on).toBeHidden()
  await expect(summer.getByRole('button', { name: /^Rear left: tyre S1,/ })).toBeVisible()
  await expect(summer.getByRole('button', { name: /^Front left: tyre S3,/ })).toBeVisible()
  await expect(summer.getByRole('button', { name: /^Rear right: tyre S4,/ })).toBeVisible()
})

/** A vehicle with a fill-up 60 days ago and the summer set on the car since then (through GraphQL), its Tyres tab open. */
async function summerOnTheCar(page: Page) {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: day(60), odometer: 1000 })
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })
  await openVehicle(page, vehicle.id, 'tyres')
  return { vehicle, day }
}

test('a flat on one tyre of a whole set: tapped on the car, the set tracked tyre by tyre on save, the line in the tyre’s history (#289)', async ({ page }) => {
  await summerOnTheCar(page)
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer).toBeVisible()

  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add entry' })
  await add.getByRole('checkbox', { name: 'The whole set' }).click()
  await add.getByRole('button', { name: 'S3, rear left tyre' }).click()
  await expect(add.getByRole('button', { name: 'S3, rear left tyre' })).toHaveAttribute('aria-pressed', 'true')
  await expectSoundLayout(page)
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()
  await expect(page.getByText('Saved for S3.')).toBeVisible()

  await expect(summer).toContainText('Tracked tyre by tyre')
  await expect(page.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3') })).toBeVisible()
  await summer.getByRole('button', { name: /^Rear left: tyre S3,/ }).click()
  const tyre = page.getByRole('dialog', { name: 'Tyre S3' })
  await expect(tyre).toContainText('Puncture repaired')
  await expectSoundLayout(page)
})

test('a repair of two tyres with one amount is one row and one expense; one tyre’s day changed alone parts it from the expense (#289)', async ({ page }) => {
  const { vehicle, day } = await summerOnTheCar(page)
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer).toBeVisible()

  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add entry' })
  await add.getByRole('checkbox', { name: 'The whole set' }).click()
  await add.getByRole('button', { name: 'S3, rear left tyre' }).click()
  await add.getByRole('button', { name: 'S4, rear right tyre' }).click()
  await add.getByLabel(/^Paid/).fill('13000')
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()
  await expect(page.getByText('Saved for S3, S4, with one expense.')).toBeVisible()
  const row = page.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3, S4') })
  await expect(row).toBeVisible()
  await expectSoundLayout(page)

  // The row's bin asks which tyres' lines go; the ask on save of a shared amount emptied for one tyre. Both looked at, then cancelled.
  await page.getByRole('button', { name: /^Move to the trash: Puncture repaired,/ }).click()
  const bin = page.getByRole('alertdialog', { name: 'Move to the trash?' })
  await expect(bin.getByRole('checkbox', { name: 'Tyre S4' })).toBeChecked()
  await expectSoundLayout(page)
  await bin.getByRole('button', { name: 'Cancel' }).click()
  await expect(bin).toBeHidden()
  await row.click()
  const both = page.getByRole('dialog', { name: 'Edit entry' })
  await both.getByRole('checkbox', { name: 'Tyre S4' }).click()
  await both.getByLabel(/^Paid/).fill('')
  await both.getByRole('button', { name: 'Save' }).click()
  const shared = page.getByRole('dialog', { name: 'The amount is shared' })
  await expect(shared.getByRole('radio', { name: /Only S3 lets go of it/ })).toBeChecked()
  await expectSoundLayout(page)
  await shared.getByRole('button', { name: 'Cancel' }).click()
  await both.getByRole('button', { name: 'Cancel' }).click()
  await expect(both).toBeHidden()

  // S3's line alone a day earlier: it parts, without an amount; S4 keeps the expense.
  await summer.getByRole('button', { name: /^Rear left: tyre S3,/ }).click()
  const tyre = page.getByRole('dialog', { name: 'Tyre S3' })
  await expect(tyre).toContainText('shared with S4')
  await tyre.getByRole('button', { name: /^Edit entry: Puncture repaired/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit entry' })
  await expect(edit.getByRole('checkbox', { name: 'Tyre S4' })).not.toBeChecked()
  await expectSoundLayout(page)
  await typeDate(page, dateField(edit, /^Day/), day(1))
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await tyre.getByRole('button', { name: 'Close' }).click()

  await expect(page.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S4') })).toBeVisible()
  await expect(page.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3') })).toBeVisible()
  type Lines = { vehicleTyres: { entries: { kind: string; day: string; amount: number | null; groupId: string | null }[] } }
  const { vehicleTyres } = await graphql<Lines>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { entries { kind day amount groupId } } }', { v: vehicle.id })
  const lines = vehicleTyres.entries.filter((e) => e.kind === 'PUNCTURE_REPAIRED').map((e) => [e.day, e.amount])
  expect(lines).toHaveLength(2)
  expect(lines).toEqual(expect.arrayContaining([[day(1), null], [expect.any(String), 13_000]])) // S3 a day earlier without an amount, S4 with it
})

test('replaces two tyres of a whole set from its History: the set tracked tyre by tyre, the old ones under Retired, the new ones at 0 (#289)', async ({ page }) => {
  await summerOnTheCar(page)
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await summer.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Michelin Primacy 4' })
  await history.getByRole('button', { name: 'Replace tyres' }).click()
  const replace = page.getByRole('dialog', { name: 'Replace tyres' })
  await replace.getByRole('button', { name: 'S1, front left tyre' }).click()
  await replace.getByRole('button', { name: 'S2, front right tyre' }).click()
  await expect(replace.getByRole('group', { name: 'New tyre S5, for S1' })).toBeVisible()
  await replace.getByRole('group', { name: 'New tyre S6, for S2' }).getByLabel(/^Name/).fill('Pilot Sport 5')
  await replace.getByLabel(/^Price/).fill('78000')
  await expectSoundLayout(page)
  await replace.getByRole('button', { name: 'Replace' }).click()
  await expect(replace).toBeHidden()
  await expect(page.getByText('Replaced. S1, S2 are under Retired.')).toBeVisible()
  await history.getByRole('button', { name: 'Cancel' }).click()

  await expect(summer).toContainText('Tracked tyre by tyre · 4 of 4 on the car since') // the retired ones are not counted
  await expect(summer.getByRole('button', { name: /^Front left: tyre S5, 0 km,/ })).toBeVisible()
  await expect(summer.getByRole('button', { name: /^Front right: tyre S6, Pilot Sport 5, 0 km,/ })).toBeVisible() // its own name too (#346)
  await expect(page.getByRole('button', { name: /^Retired tyre S1, Michelin Primacy 4 · Damaged, / })).toBeVisible()
  await summer.getByRole('button', { name: /^Front right: tyre S6,/ }).click()
  const s6 = page.getByRole('dialog', { name: 'Tyre S6' })
  await expect(s6.getByText('Pilot Sport 5')).toBeVisible() // its own name
  await s6.getByRole('button', { name: 'Close' }).click()
  await expectSoundLayout(page)
  await page.getByRole('button', { name: /^Retired tyre S2, Michelin Primacy 4 · / }).click()
  const retired = page.getByRole('dialog', { name: 'Tyre S2' })
  await expect(retired).toContainText('Retired on')
  await expect(retired.getByRole('button', { name: 'Replace this tyre' })).toHaveCount(0)
  await expectSoundLayout(page)
})

// ---- an expense's tyre details (#290) -------------------------------------------------------------------------

/** Opens Add expense on the Expenses tab, and picks what was done in its tyre details. */
async function chooseKind(page: Page, dialog: Locator, kind: string) {
  const group = dialog.getByRole('group', { name: 'Tyre details' })
  await group.getByRole('combobox', { name: 'What was done' }).click()
  await page.getByRole('option', { name: kind }).click()
  return group
}

test('an expense whose category is Tyres puts two tyres of a whole set on the tyre log: one row, the amount once, the chip on the Expenses tab (#290)', async ({ page }) => {
  const { day } = await summerOnTheCar(page)
  await page.getByRole('tab', { name: 'Expenses' }).click()
  await page.getByRole('button', { name: 'Add expense' }).click()
  const add = page.getByRole('dialog', { name: 'Add expense' })
  await add.getByLabel(/^Category/).fill('Tyres')
  const group = await chooseKind(page, add, 'Puncture repaired')
  await expect(add.getByLabel('Title')).toHaveValue('Puncture repaired: Michelin Primacy 4')
  await group.getByRole('checkbox', { name: 'The whole set' }).click()
  await group.getByRole('button', { name: 'S3, rear left tyre' }).click()
  await group.getByRole('button', { name: 'S4, rear right tyre' }).click()
  await add.getByLabel('Amount').fill('13000')
  await typeDate(page, dateField(add, /^Date/), day(2))
  await expectSoundLayout(page)
  await add.getByRole('button', { name: 'Add expense' }).click()
  await expect(add).toBeHidden()
  await expect(page.getByText('Saved for S3, S4, with one expense.')).toBeVisible()

  const row = page.getByRole('row').filter({ hasText: 'Puncture repaired: Michelin Primacy 4' })
  await expect(row).toContainText('Tyre log')
  await page.getByRole('tab', { name: 'Tyres' }).click()
  const log = page.getByRole('region', { name: 'Tyre log' })
  await expect(log.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3, S4') })).toHaveCount(1)
  await expect(log.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3, S4') })).toContainText('13,000')
  await expect(page.getByRole('article', { name: 'Michelin Primacy 4' })).toContainText('Tracked tyre by tyre')
})

test('an expense the tyre log made: what was done changed in Edit expense, removed from the tyre log, and linked again once its line is restored (#290)', async ({ page }) => {
  const { vehicle, day } = await summerOnTheCar(page)
  await page.getByRole('tab', { name: 'Expenses' }).click()
  await page.getByRole('button', { name: 'Add expense' }).click()
  const add = page.getByRole('dialog', { name: 'Add expense' })
  await add.getByRole('switch', { name: 'Tyre details' }).click()
  await chooseKind(page, add, 'Wheel balancing')
  await add.getByLabel('Amount').fill('8000')
  await typeDate(page, dateField(add, /^Date/), day(3))
  await add.getByRole('button', { name: 'Add expense' }).click()
  await expect(add).toBeHidden()

  // What was done changed from the Expenses tab: the line changes with it.
  const row = page.getByRole('row').filter({ hasText: 'Wheel balancing: Michelin Primacy 4' })
  await row.getByRole('button', { name: /^Edit the expense/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit expense' })
  await expect(edit.getByRole('switch', { name: 'Tyre details' })).toHaveCount(0)
  await chooseKind(page, edit, 'Storage fee')
  await expectSoundLayout(page)
  await edit.getByRole('button', { name: /^Save/ }).click()
  await expect(edit).toBeHidden()
  type Lines = { vehicleTyres: { entries: { id: string; kind: string; expenseId: string | null }[] } }
  const linesOf = async () => (await graphql<Lines>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { entries { id kind expenseId } } }', { v: vehicle.id })).vehicleTyres.entries
  await expect.poll(async () => (await linesOf()).filter((e) => e.expenseId).map((e) => e.kind)).toEqual(['STORAGE_FEE'])

  // Removed from the tyre log: the line to the trash, the expense stays, its banner says so (once the edit's toast has gone: toasts queue).
  await expect(page.getByText('Saved.')).toBeHidden({ timeout: 15_000 })
  await row.getByRole('button', { name: /^Edit the expense/ }).click()
  const again = page.getByRole('dialog', { name: 'Edit expense' })
  await again.getByRole('button', { name: 'Remove from the tyre log' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Remove it from the tyre log?' })
  await expectSoundLayout(page)
  await confirm.getByRole('button', { name: 'Remove from the tyre log' }).click()
  await expect(page.getByText('Removed from the tyre log. Its line is in the trash.')).toBeVisible()
  await expect(again.getByText(/Its line is in the trash: restoring it there links them again\./)).toBeVisible()
  await expect(again.getByRole('group', { name: 'Tyre details' })).toHaveCount(0)
  await again.getByRole('button', { name: 'Cancel' }).click()

  // Restored from the Trash page: the two are linked again.
  await page.goto('/trash?tab=tyres')
  await pageLoaded(page)
  await page.getByRole('row').filter({ hasText: 'Storage fee' }).getByRole('button', { name: /^Restore/ }).click()
  await expect.poll(async () => (await linesOf()).filter((e) => e.expenseId).map((e) => e.kind)).toEqual(['STORAGE_FEE'])
})

test('a plain expense given tyre details in Edit expense is put on the tyre log (#290)', async ({ page }) => {
  const { vehicle, day } = await summerOnTheCar(page)
  await addExpense(page, vehicle.id, { title: 'Tyre hotel', date: day(5), amount: 6000 })
  await openVehicle(page, vehicle.id, 'expenses')
  await page.getByRole('row').filter({ hasText: 'Tyre hotel' }).getByRole('button', { name: /^Edit the expense/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit expense' })
  await edit.getByRole('switch', { name: 'Tyre details' }).click()
  await expect(edit.getByLabel(/^Category/)).toHaveValue('Tyres') // an empty category takes the tyre one
  await chooseKind(page, edit, 'Storage fee')
  await expectSoundLayout(page)
  await edit.getByRole('button', { name: /^Save/ }).click()
  await expect(edit).toBeHidden()
  await page.getByRole('tab', { name: 'Tyres' }).click()
  await expect(page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Storage fee', 'Michelin Primacy 4') })).toContainText('6,000')
})

test('a visit with tyre details: with an amount its expense is the line\'s, without one the line is logged alone (#290)', async ({ page }) => {
  const { vehicle } = await summerOnTheCar(page)
  await addDueRecurring(page, vehicle.id, 'Wheel balancing', 'Tyres')
  await addDueRecurring(page, vehicle.id, 'Tyre hotel', 'Storage')
  await openVehicle(page, vehicle.id, 'recurring')

  await page.getByRole('button', { name: 'Mark Wheel balancing as done' }).click()
  const paid = page.getByRole('dialog', { name: 'Mark as done: Wheel balancing' })
  await chooseKind(page, paid, 'Wheel balancing') // the schedule's category Tyres opened the section
  await paid.getByLabel('Amount (optional)').fill('8000')
  await expect(paid.getByLabel('Expense title')).toHaveValue('Wheel balancing') // the schedule's title stays
  await expectSoundLayout(page)
  await paid.getByRole('button', { name: 'Mark as done' }).click()
  await expect(paid).toBeHidden()

  await page.getByRole('button', { name: 'Mark Tyre hotel as done' }).click()
  const alone = page.getByRole('dialog', { name: 'Mark as done: Tyre hotel' })
  await alone.getByRole('switch', { name: 'Tyre details' }).click()
  await chooseKind(page, alone, 'Storage fee')
  await expect(alone.getByText('Without an amount the line is logged on its own, with no expense.')).toBeVisible()
  await alone.getByRole('button', { name: 'Mark as done' }).click()
  await expect(alone).toBeHidden()
  await expect(page.getByText('Marked as done. Logged on the tyre log, without an amount.')).toBeVisible()

  await page.getByRole('tab', { name: 'Tyres' }).click()
  const log = page.getByRole('region', { name: 'Tyre log' })
  await expect(log.getByRole('button', { name: tyreLogRow('Wheel balancing', 'Michelin Primacy 4') })).toContainText('8,000')
  await expect(log.getByRole('button', { name: tyreLogRow('Storage fee', 'Michelin Primacy 4') })).toBeVisible()
  await page.getByRole('tab', { name: 'Expenses' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Wheel balancing' })).toContainText('Tyre log')
})

test('estimates a used set from the fuel log: the usual months, what the log cannot cover, Use it, and the same offer in the rough figure dialog (#291)', async ({ page }) => {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  // The fuel log: 8,000 km over the last 200 days. The set is older than that.
  await logRefueling(page, vehicle.id, { date: day(200), odometer: 1000 })
  await logRefueling(page, vehicle.id, { date: day(100), odometer: 6000 })
  await logRefueling(page, vehicle.id, { date: day(10), odometer: 9000 })
  await openVehicle(page, vehicle.id, 'tyres')

  await page.getByRole('button', { name: /^Add (a tyre set|the tyres on the car)$/ }).first().click()
  const add = page.getByRole('dialog', { name: 'Add a tyre set' })
  await add.getByLabel(/^Name/).fill('Vredestein Quatrac')
  await add.getByRole('radio', { name: 'All-season' }).check({ force: true }) // the whole year: the figure does not depend on the day the test runs
  await add.getByRole('radio', { name: 'In storage' }).check({ force: true })
  const estimate = add.getByRole('button', { name: 'Estimate from the fuel log' })
  await expect(estimate).toBeDisabled()
  await typeDate(page, dateField(add, /In use since/), day(500))
  await estimate.click()

  const months = add.getByRole('group', { name: 'Usual months' })
  await expect(months.getByRole('checkbox')).toHaveCount(12)
  await expect(add.getByText(/^≈ 8,000 km in the whole year, from .* to today, as the fuel log measured them\.$/)).toBeVisible()
  await expect(add.getByText(/^Not covered, before the fuel log: /)).toBeVisible()
  await expectSoundLayout(page) // the panel and its twelve toggles, at both sizes

  // A month taken out asks again and says the months are the set's own; Season's months goes back.
  await months.getByRole('checkbox', { name: 'January' }).uncheck({ force: true })
  await expect(add.getByText("Changed from its season's.")).toBeVisible()
  await add.getByRole('button', { name: "Season's months" }).click()
  await expect(add.getByText(/^≈ 8,000 km in the whole year/)).toBeVisible()
  await add.getByRole('button', { name: /^Use the estimate, 8,000 km/ }).click()
  await expect(add.getByLabel(/^Driven so far, roughly/)).toHaveValue('8000')
  await add.getByRole('button', { name: 'Save set' }).click()
  await expect(add).toBeHidden()

  const card = page.getByRole('article', { name: 'Vredestein Quatrac' })
  await expect(card).toContainText('≈ 8,000 km')

  // The rough figure dialog offers the same, up to the day the figure stands for.
  await card.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Vredestein Quatrac' })
  await history.getByRole('button', { name: /the rough figure$/i }).click()
  const rough = page.getByRole('dialog', { name: 'The rough figure' })
  await rough.getByRole('button', { name: 'Estimate from the fuel log' }).click()
  await expect(rough.getByText(/^≈ 8,000 km in the whole year/)).toBeVisible()
  await expect(rough.getByText(/^Not covered, before the fuel log: /)).toBeVisible()
  await expectSoundLayout(page)
})


/**
 * A summer set on the car and a winter one in storage reminded from this month (#292): the server's today is the UTC date, so the month is
 * taken from it and the test does not depend on the day it runs.
 */
async function storedSetDueNow(page: Page) {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: day(60), odometer: 1000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60), reminderMonth: 0 } })
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(400), fitted: false, day: day(0), reminderMonth: new Date().getUTCMonth() + 1 } })
  return vehicle
}

test('the swap reminder on the Tyres tab: Not this season and Undo, then Swap tyres from the note puts the set on (#292)', async ({ page }) => {
  const vehicle = await storedSetDueNow(page)
  await openVehicle(page, vehicle.id, 'tyres')

  const note = page.getByRole('status').filter({ hasText: 'Time to fit the winter tyres' })
  await expect(note).toContainText('Continental WinterContact is in storage, and you asked to be reminded from')
  // The order on the tab (#332's decision 93): the note, then the timeline, then the sets.
  const top = async (locator: Locator) => (await locator.boundingBox())!.y
  const timelineTop = await top(timelineOf(page).getByRole('heading', { name: 'Timeline' }))
  expect(await top(note)).toBeLessThan(timelineTop)
  expect(timelineTop).toBeLessThan(await top(page.getByRole('article', { name: 'Michelin Primacy 4' })))
  await expectSoundLayout(page) // the note above the timeline and the sets, its buttons wrapping on a phone

  await note.getByRole('button', { name: 'Not this season: Continental WinterContact' }).click()
  await expect(page.getByText('Time to fit the winter tyres')).toBeHidden()
  await expect(page.getByRole('article', { name: 'Continental WinterContact' })).toContainText('Reminder off for this season.')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(note).toContainText('Time to fit the winter tyres')

  await note.getByRole('button', { name: 'Swap tyres: fit Continental WinterContact' }).click()
  const swap = page.getByRole('dialog', { name: 'Swap tyres' })
  await swap.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(swap).toBeHidden()
  await expect(page.getByText('Time to fit the winter tyres')).toBeHidden()
  await expect(page.getByRole('article', { name: 'Continental WinterContact' }).getByText(/^On since /)).toBeVisible()
})

test('the swap reminder on the home card and in the notifications: the row after the schedules, Swap from the card, the notification to the Tyres tab (#292)', async ({ page }) => {
  const vehicle = await storedSetDueNow(page)
  await addDueRecurring(page, vehicle.id, 'Vignette')
  await page.goto('/')
  await pageLoaded(page)

  const card = page.getByRole('link', { name: `Open ${vehicle.name}` }).locator('xpath=ancestor::li[1]')
  const rows = card.getByRole('list', { name: 'Needs attention' }).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Vignette')
  await expect(rows.last()).toContainText('Time to swap')
  await expect(rows.last()).toContainText('Continental WinterContact')
  await expectSoundLayout(page) // the row and its two buttons on the card, at both sizes

  // The notification: which tyres, on which car, and the way to its Tyres tab.
  await page.getByRole('button', { name: /^Notifications, \d+ unread$/ }).click()
  const bell = page.getByRole('dialog', { name: 'Notifications' })
  const text = `Time to fit the winter tyres: Continental WinterContact on ${vehicle.name} is in storage, and its month has come.`
  await bell.getByRole('list', { name: 'Latest notifications' }).getByRole('link', { name: text }).click()
  await expect(page.getByRole('tab', { name: 'Tyres', selected: true })).toBeVisible()
  await expect(page.getByText('Time to fit the winter tyres').first()).toBeVisible()

  // Swap from the card: the dialog on the home page with the set chosen; done, the row leaves.
  await page.goto('/')
  await pageLoaded(page)
  await rows.last().getByRole('button', { name: `Swap to Continental WinterContact on ${vehicle.name}` }).click()
  const swap = page.getByRole('dialog', { name: 'Swap tyres' })
  await expect(swap.getByText('Continental WinterContact').first()).toBeVisible()
  await expectSoundLayout(page)
  await swap.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(swap).toBeHidden()
  await expect(card.getByText('Time to swap')).toBeHidden()
  await expect(rows).toHaveCount(1)
})

/**
 * Two sets with a history for the timeline (#332): winter on from 160 days ago to 100 days ago, nothing for two weeks, then summer on
 * since 86 days ago. Neither set reminds (`reminderMonth: 0`), so no swap note sits above the card whatever month the test runs in.
 */
async function historyWithAGap(page: Page) {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: day(200), odometer: 1000 })
  await logRefueling(page, vehicle.id, { date: day(10), odometer: 9000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { sets { set { id name } } } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, reminderMonth: 0, fitted: false, day: day(0) }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400) } })
  const sets = (await graphql<{ addTyreSet: { sets: { set: { id: string; name: string } }[] } }>(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(400) } })).addTyreSet.sets
  const id = (name: string) => sets.find((s) => s.set.name === name)!.set.id
  const add = 'mutation($i: AddTyreInstallationInput!) { addTyreInstallation(input: $i) { vehicleId } }'
  await graphql(page, add, { i: { setId: id('Continental WinterContact'), from: day(160), until: day(100), pairOneFront: null, odometerFrom: null, odometerUntil: null } })
  await graphql(page, add, { i: { setId: id('Michelin Primacy 4'), from: day(86), until: null, pairOneFront: null, odometerFrom: null, odometerUntil: null } })
  return { vehicle, day }
}

const timelineOf = (page: Page) => page.locator('[data-timeline]')

test('the timeline: the sets side by side, a gap filled with the set before it, the Show menu kept after a reload, and zoom (#332)', async ({ page }) => {
  const { vehicle } = await historyWithAGap(page)
  await openVehicle(page, vehicle.id, 'tyres')
  const timeline = timelineOf(page)
  await expect(timeline.getByRole('heading', { name: 'Timeline' })).toBeVisible()
  const picture = timeline.getByRole('group', { name: 'Timeline picture, scrolls sideways' })
  await expect(picture.getByRole('button', { name: /^Michelin Primacy 4, on the car .* to today, .*\. Edit$/ })).toBeVisible()
  await expect(picture.getByRole('button', { name: /^Continental WinterContact, on the car .*\. Edit$/ })).toBeVisible()
  await expectSoundLayout(page) // the page never scrolls sideways; the picture scrolls inside its box

  // The gap: the winter set simply stayed on until the summer one went on.
  await picture.getByRole('button', { name: /^No set recorded from .* Fill in$/ }).evaluate((el: HTMLElement) => el.click())
  const fill = page.getByRole('dialog', { name: 'Which set was on the car?' })
  await expect(fill.getByRole('combobox', { name: 'Set' })).toContainText('Continental WinterContact')
  await expectSoundLayout(page)
  await fill.getByRole('button', { name: 'Save' }).click()
  await expect(fill).toBeHidden()
  await expect(picture.getByRole('button', { name: /^No set recorded/ })).toHaveCount(0)
  // Now one came off the day the other went on: a swap, with its handle.
  await expect(picture.getByRole('button', { name: /^Swap on .*: Continental WinterContact off, Michelin Primacy 4 on\. Move the swap$/ })).toBeVisible()

  // The Show menu: the table off and a set hidden, said in its summary and kept with the account.
  await timeline.getByRole('button', { name: 'Show' }).click()
  await timeline.getByRole('checkbox', { name: 'Table' }).uncheck()
  await timeline.getByRole('checkbox', { name: 'Continental WinterContact' }).uncheck()
  await expect(timeline.getByText('All · 3 of 5 shown · 1 set hidden')).toBeVisible()
  await expect(timeline.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0)
  await expectSoundLayout(page) // the open menu, at both sizes
  await expect
    .poll(async () => (await graphql<{ uiSettings: { timeline: { layers: string[]; hiddenSets: string[] } | null } }>(page, '{ uiSettings { timeline { layers hiddenSets } } }')).uiSettings.timeline?.hiddenSets.length)
    .toBe(1)
  await page.reload()
  await pageLoaded(page)
  await expect(timelineOf(page).getByText('All · 3 of 5 shown · 1 set hidden')).toBeVisible()
  await expect(timelineOf(page).getByRole('button', { name: /^Continental WinterContact, on the car/ })).toHaveCount(0)

  // Zoom: a wider picture inside the same box.
  const box = timelineOf(page).getByRole('group', { name: 'Timeline picture, scrolls sideways' })
  const width = () => box.evaluate((el) => el.scrollWidth)
  const before = await width()
  await timelineOf(page).getByRole('button', { name: 'Zoom in' }).click()
  await expect(timelineOf(page).getByText('2×')).toBeVisible()
  await expect.poll(width).toBeGreaterThan(before * 1.5)
  await expectSoundLayout(page)
})

test('the timeline: a swap moved from its handle’s dialog, both periods with it, and taken back with Undo (#332)', async ({ page }) => {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: day(200), odometer: 1000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, reminderMonth: 0 }
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(400), fitted: true, day: day(160) } })
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(90) } })
  await openVehicle(page, vehicle.id, 'tyres')
  const timeline = timelineOf(page)
  const periods = async () =>
    (await graphql<{ vehicleTyres: { sets: { set: { name: string }; installations: { installation: { from: string; until: string | null } }[] }[] } }>(
      page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { set { name } installations { installation { from until } } } } }', { v: vehicle.id },
    )).vehicleTyres.sets.map((s) => `${s.set.name}: ${s.installations.map((i) => `${i.installation.from}..${i.installation.until ?? ''}`).join(' ')}`).sort()

  await timeline.getByRole('group', { name: 'Timeline picture, scrolls sideways' }).getByRole('button', { name: /Continental WinterContact off, Michelin Primacy 4 on\. Move the swap$/ }).evaluate((el: HTMLElement) => el.click())
  const move = page.getByRole('dialog', { name: 'Move the swap' })
  await expect(move.getByText('Continental WinterContact came off and Michelin Primacy 4 went on that day. A new day moves both.')).toBeVisible()
  await typeDate(page, dateField(move, /Day of the swap/), day(80))
  await expectSoundLayout(page)
  await move.getByRole('button', { name: 'Save' }).click()
  await expect(move).toBeHidden()
  await expect(page.getByText(/^Swap moved to /)).toBeVisible()
  expect(await periods()).toEqual([`Continental WinterContact: ${day(160)}..${day(80)}`, `Michelin Primacy 4: ${day(80)}..`])

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(periods).toEqual([`Continental WinterContact: ${day(160)}..${day(90)}`, `Michelin Primacy 4: ${day(90)}..`])
})

test('the timeline: on a desktop a swap is dragged by its handle to another day, the day shown above it, and Undo takes it back (#332)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a drag is a mouse’s: a touch opens the dialog')
  await page.emulateMedia({ reducedMotion: 'reduce' }) // nothing moves under the pointer but the handle
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, reminderMonth: 0 }
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(300), fitted: true, day: day(200) } })
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(300), fitted: true, day: day(100) } })
  await openVehicle(page, vehicle.id, 'tyres')
  const firstDay = async () =>
    (await graphql<{ vehicleTyres: { sets: { set: { name: string }; installations: { installation: { from: string } }[] }[] } }>(
      page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { set { name } installations { installation { from } } } } }', { v: vehicle.id },
    )).vehicleTyres.sets.find((s) => s.set.name === 'Michelin Primacy 4')!.installations[0].installation.from

  const handle = timelineOf(page).getByRole('group', { name: 'Timeline picture, scrolls sideways' }).getByRole('button', { name: /Move the swap$/ })
  await handle.scrollIntoViewIfNeeded()
  const box = (await handle.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 40, y, { steps: 8 })
  await expect(timelineOf(page).getByRole('status')).toBeVisible() // the day under the pointer
  await page.mouse.up()

  await expect(page.getByText(/^Swap moved to /)).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0) // a drag opens no dialog
  await expect.poll(firstDay).not.toBe(day(100))
  expect((await firstDay()) < day(100)).toBe(true) // dragged left: earlier
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(firstDay).toBe(day(100))
})

test('the timeline: a period that was another set’s is moved there from its bar, its line with it (#332)', async ({ page }) => {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { sets { set { id name } } } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, reminderMonth: 0, fitted: false, day: day(0) }
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(900) } })
  const sets = (await graphql<{ addTyreSet: { sets: { set: { id: string; name: string } }[] } }>(page, addSet, { i: { ...set, name: 'Spare all-season', season: 'ALL_SEASON', since: day(400) } })).addTyreSet.sets
  const winter = sets.find((s) => s.set.name === 'Continental WinterContact')!.set.id
  // Logged for the winter set, but it was the spare one that fortnight.
  await graphql(page, 'mutation($i: AddTyreInstallationInput!) { addTyreInstallation(input: $i) { vehicleId } }', { i: { setId: winter, from: day(120), until: day(106), pairOneFront: true } })
  await openVehicle(page, vehicle.id, 'tyres')
  const state = async () => {
    const tyres = (await graphql<{ vehicleTyres: { sets: { set: { id: string; name: string }; installations: { installation: { pairOneFront: boolean | null } }[] }[]; entries: { kind: string; setId: string | null }[] } }>(
      page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { set { id name } installations { installation { pairOneFront } } } entries { kind setId } } }', { v: vehicle.id },
    )).vehicleTyres
    const name = (id: string | null) => tyres.sets.find((s) => s.set.id === id)?.set.name
    return { periods: tyres.sets.map((s) => `${s.set.name}: ${s.installations.map((i) => String(i.installation.pairOneFront)).join(',')}`).sort(), lines: tyres.entries.map((e) => `${e.kind} ${name(e.setId)}`) }
  }

  await timelineOf(page).getByRole('group', { name: 'Timeline picture, scrolls sideways' }).getByRole('button', { name: /^Continental WinterContact, on the car .* Edit$/ }).evaluate((el: HTMLElement) => el.click())
  const dialog = page.getByRole('dialog', { name: 'Edit the period' })
  await expect(dialog.getByText('Which set was on the car, and from when to when.')).toBeVisible()
  await dialog.getByRole('combobox', { name: 'Set' }).click()
  await page.getByRole('option', { name: 'All-season: Spare all-season' }).click()
  await expect(dialog.getByRole('combobox', { name: 'Pairs' })).toContainText('pairs not recorded') // not the winter set's pairs
  await expectSoundLayout(page)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect(timelineOf(page).getByRole('group', { name: 'Timeline picture, scrolls sideways' }).getByRole('button', { name: /^Spare all-season, on the car .* Edit$/ })).toBeVisible()
  expect(await state()).toEqual({ periods: ['Continental WinterContact: ', 'Spare all-season: null'], lines: ['SWAP Spare all-season'] })
})
