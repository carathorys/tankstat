import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { addDueRecurring, addVehicle, graphql, logRefueling, openVehicle, pageLoaded, signIn, signInAsNewUser, tyreLogRow } from './support/app.ts'
import { expectSoundLayout } from './support/layout.ts'

/**
 * Takes the browser offline once the app is stored for it: offline, the dialogs' chunks come only from the service worker's cache, which
 * the worker fills while it installs, in the background after the first visit. A test that went offline before it was done met "This page
 * is not available offline yet." in a dialog it opened (#290's CI). The worker claims the page once it is active (`clientsClaim`), and it
 * activates only after its install stored every file, so an active worker controlling the page means everything is there.
 */
/** Types a day into a date field (the MUI X field's sections in the order the language shows them), as `tyres.e2e.ts` does. */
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

async function goOffline(page: Page, context: BrowserContext) {
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker?.ready
    return !!registration?.active && !!navigator.serviceWorker.controller
  }, undefined, { timeout: 60_000 })
  await context.setOffline(true)
}

// Working without the server: the device downloads a vehicle, the browser goes offline, a refuelling is kept on the device, and it
// reaches the server once the browser is back online. Only in-app navigation while offline (the address bar would need the server).

test('keeps a refuelling made offline and sends it when the server is back', async ({ page, context }) => {
  // The download and the poll below may take 30 s each on a busy runner: more than the default for the whole test.
  test.setTimeout(90_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const today = new Date().toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: today, volume: 35, odometer: 1000 })

  // Download what the device keeps, now rather than whenever the app gets to it.
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })

  await openVehicle(page, vehicle.id, 'refuelings')
  await expect(page.getByRole('row').filter({ hasText: '35 L' })).toBeVisible()

  await goOffline(page, context)
  await page.getByRole('button', { name: 'Add refuelling' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add refuelling' })
  await dialog.getByLabel(/^Volume/).fill('22.5')
  await dialog.getByLabel('Total cost').fill('13500')
  await dialog.getByLabel(/^Odometer/).fill('1400')
  await dialog.getByRole('button', { name: 'Add refuelling' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Saved on this device · syncs when online.')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: '22.5 L' })).toBeVisible()

  await context.setOffline(false)
  // Once the server answers again the device sends what it kept: the server then has the refuelling.
  await expect
    .poll(
      async () => {
        const data = await graphql<{ refuelings: { volume: number }[] }>(
          page,
          'query($v: UUID!) { refuelings(vehicleId: $v) { volume } }',
          { v: vehicle.id },
        )
        return data.refuelings.map((r) => r.volume).sort((a, b) => a - b)
      },
      { timeout: 60_000 },
    )
    .toEqual([22.5, 35])
})

test('signs out while offline: warns of the change not sent, deletes it, and the server ends the session once it is back', async ({ page, context, isMobile }) => {
  // The download alone may take 30 s on a busy runner (below): more than the default for the whole test.
  test.setTimeout(90_000)
  const user = await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  // A log on the server first: offline, the dialog takes its currency from the vehicle's last log.
  await logRefueling(page, vehicle.id, { date: new Date().toISOString().slice(0, 10), volume: 35, odometer: 800 })
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'refuelings')

  // A change only this device holds.
  await goOffline(page, context)
  await page.getByRole('button', { name: 'Add refuelling' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add refuelling' })
  await dialog.getByLabel(/^Volume/).fill('18')
  await dialog.getByLabel('Total cost').fill('11000')
  await dialog.getByLabel(/^Odometer/).fill('900')
  await dialog.getByRole('button', { name: 'Add refuelling' }).click()
  await expect(page.getByText('Saved on this device · syncs when online.')).toBeVisible()

  if (isMobile) await page.getByRole('button', { name: 'Show menu' }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  const warning = page.getByRole('alertdialog', { name: 'Sign out and delete what was not sent?' })
  await expect(warning).toContainText('1 change made on this device has not reached the server yet.')
  await warning.getByRole('button', { name: 'Sign out and delete' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible() // offline too: nothing waits for the server

  // Back online: the device tells the server as soon as it answers again (#236), whose session for these cookies then names nobody. Up to
  // 40 s: a tell made on the return that fails is told again only after `RETRY_MS` (30 s), never in a loop with the probes.
  await context.setOffline(false)
  await expect
    .poll(async () => (await graphql<{ session: { user: { id: string } | null } }>(page, '{ session { user { id } } }')).session.user, { timeout: 40_000 })
    .toBeNull()

  // Signed in again, the deleted change is not sent: the server never had it, and the device no longer has it.
  await signIn(page, user)
  await page.reload()
  await pageLoaded(page)
  const data = await graphql<{ refuelings: { volume: number }[] }>(page, 'query($v: UUID!) { refuelings(vehicleId: $v) { volume } }', { v: vehicle.id })
  expect(data.refuelings.map((r) => r.volume)).toEqual([35])
  await expect(page.getByText(/not synced/)).toHaveCount(0)
})


test('keeps tyre changes made offline (a swap, a trash, a retire, a reading, an amount), shows them done, and sends them in order when the server is back (#287)', async ({ page, context }) => {
  // The download and the poll below may take 30 s each on a busy runner: more than the default for the whole test.
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) } })
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(400), fitted: false, day: day(0) } })

  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'tyres')
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  const winter = page.getByRole('article', { name: 'Continental WinterContact' })
  await expect(winter).toBeVisible()

  await goOffline(page, context)
  // A swap today with the day's reading: the winter set goes on, shown done and marked.
  await summer.getByRole('button', { name: 'Swap tyres' }).click()
  const swap = page.getByRole('dialog', { name: 'Swap tyres' })
  await expect(swap.getByText(/^You are offline\./)).toBeVisible()
  await swap.getByLabel(/^Odometer/).fill('1500')
  await expectSoundLayout(page)
  await swap.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(swap).toBeHidden()
  await expect(page.getByText('Saved on this device · syncs when online.')).toBeVisible()
  await expect(winter.getByText('Changed · not synced')).toBeVisible()
  await expect(winter.getByRole('button', { name: 'Swap tyres' })).toBeVisible() // on the car now
  await expectSoundLayout(page) // the tab with its marks

  // The swap the waiting one cut, moved to the trash with its line: made on what a waiting change changed.
  await summer.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Michelin Primacy 4' })
  await history.getByRole('button', { name: /^Move to the trash: Tyre swap/ }).click()
  await page.getByRole('alertdialog', { name: 'Move to the trash?' }).getByRole('button', { name: 'Move to the trash' }).click()
  await expect(history.getByRole('listitem')).toHaveCount(0)
  await history.getByRole('button', { name: 'Cancel' }).click()

  // The set that came off, retired: a change with its day.
  await summer.getByRole('button', { name: 'Retire' }).click()
  await page.getByRole('alertdialog', { name: 'Retire this set?' }).getByRole('button', { name: 'Retire set' }).click()
  await expect(page.getByRole('heading', { name: 'Retired' })).toBeVisible()

  // The waiting swap's reading corrected on its line of the tyre log.
  await page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Tyre swap', 'Continental WinterContact') }).click()
  const reading = page.getByRole('dialog', { name: 'Edit entry' })
  await reading.getByLabel(/^Odometer/).fill('1550')
  await reading.getByRole('button', { name: 'Save' }).click()
  await expect(reading).toBeHidden()

  // A line with an amount (#288): shown with it in the tyre log at once; its expense is made once the change reaches the server.
  await page.getByRole('button', { name: 'Add entry' }).click()
  const paid = page.getByRole('dialog', { name: 'Add entry' })
  await paid.getByLabel(/^Paid/).fill('9000')
  await paid.getByRole('button', { name: 'Save' }).click()
  await expect(paid).toBeHidden()
  await expect(page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: /, Puncture repaired .*9,000/ })).toBeVisible()
  // On the Expenses tab, the expense it will make: new, not synced, with its chip.
  await page.getByRole('tab', { name: 'Expenses' }).click()
  const waitingExpense = page.getByRole('row').filter({ hasText: /^.*Puncture repaired/ })
  await expect(waitingExpense).toContainText('Tyre log')
  await expect(waitingExpense.getByRole('button', { name: /New · not synced/ })).toBeVisible()
  await expectSoundLayout(page)
  await page.getByRole('tab', { name: 'Tyres' }).click()

  await context.setOffline(false)
  // Once the server answers again the device sends the four changes in order: every one applied, none parked.
  type Tyres = { vehicleTyres: { sets: { onTheCar: boolean; set: { name: string; isRetired: boolean }; installations: { installation: { from: string } }[] }[]; entries: { kind: string; day: string; odometer: number | null; amount: number | null }[] } }
  await expect
    .poll(
      async () => {
        const { vehicleTyres } = await graphql<Tyres>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { onTheCar set { name isRetired } installations { installation { from } } } entries { kind day odometer amount } } }', { v: vehicle.id })
        return { sets: vehicleTyres.sets.map((s) => [s.set.name, s.onTheCar, s.set.isRetired, s.installations.length]), entries: vehicleTyres.entries }
      },
      { timeout: 60_000 },
    )
    .toEqual({
      sets: [['Continental WinterContact', true, false, 1], ['Michelin Primacy 4', false, true, 0]],
      entries: [{ kind: 'SWAP', day: day(0), odometer: 1550, amount: null }, { kind: 'PUNCTURE_REPAIRED', day: day(0), odometer: null, amount: 9000 }],
    })
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
  await expect(winter.getByText('Changed · not synced')).toBeHidden()
})

test('breaks a set up offline and relabels a tyre: shown done at once, sent in order when the server is back (#289)', async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'tyres')
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer).toBeVisible()

  await goOffline(page, context)
  await summer.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Michelin Primacy 4' })
  await history.getByRole('button', { name: 'Track tyres one by one' }).click()
  const breakUp = page.getByRole('dialog', { name: 'Track tyres one by one' })
  await expect(breakUp.getByText(/^You are offline\./)).toBeVisible()
  await breakUp.getByRole('button', { name: 'Track one by one' }).click()
  await expect(breakUp).toBeHidden()
  await history.getByRole('button', { name: 'Cancel' }).click()
  await expect(summer.getByText('Changed · not synced')).toBeVisible()
  await summer.getByRole('button', { name: /^Front left: tyre S1,/ }).click()
  const tyre = page.getByRole('dialog', { name: 'Tyre S1' })
  await tyre.getByLabel(/^Label/).fill('S1a')
  await tyre.getByRole('button', { name: 'Save label' }).click()
  await tyre.getByRole('button', { name: 'Close' }).click()
  await expect(summer.getByRole('button', { name: /^Front left: tyre S1a,/ })).toBeVisible()
  await expectSoundLayout(page)

  await context.setOffline(false)
  type Tyres = { vehicleTyres: { sets: { set: { brokenUpOn: string | null }; tyres: { corner: string | null; tyre: { label: string } }[] }[] } }
  await expect
    .poll(
      async () => {
        const { vehicleTyres } = await graphql<Tyres>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { set { brokenUpOn } tyres { corner tyre { label } } } } }', { v: vehicle.id })
        return vehicleTyres.sets[0].tyres.map((t) => [t.tyre.label, t.corner])
      },
      { timeout: 60_000 },
    )
    .toEqual([['S1a', 'FRONT_LEFT'], ['S2', 'FRONT_RIGHT'], ['S3', 'REAR_LEFT'], ['S4', 'REAR_RIGHT']])
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
  await expect(summer.getByText('Changed · not synced')).toBeHidden()
})

test('a flat on two tyres of a whole set offline: the set tracked tyre by tyre on save, one expense, shown done and sent when back (#289)', async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'tyres')
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer).toBeVisible()

  await goOffline(page, context)
  await page.getByRole('button', { name: 'Add entry' }).click()
  const add = page.getByRole('dialog', { name: 'Add entry' })
  await expect(add.getByText(/^You are offline\./)).toBeVisible()
  await add.getByRole('checkbox', { name: 'The whole set' }).click()
  await add.getByRole('button', { name: 'S3, rear left tyre' }).click()
  await add.getByRole('button', { name: 'S4, rear right tyre' }).click()
  await add.getByLabel(/^Paid/).fill('13000')
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()
  await expect(summer.getByText('Changed · not synced')).toBeVisible()
  await expect(summer.getByRole('button', { name: /^Rear left: tyre S3,/ })).toBeVisible()
  await expect(page.getByRole('button', { name: tyreLogRow('Puncture repaired', 'Michelin Primacy 4 · S3, S4') })).toBeVisible()
  await expectSoundLayout(page)

  await context.setOffline(false)
  type Tyres = { vehicleTyres: { sets: { set: { brokenUpOn: string | null }; spent: { amount: number }[] }[]; entries: { kind: string; groupId: string | null; amount: number | null }[] } }
  await expect
    .poll(
      async () => {
        const { vehicleTyres } = await graphql<Tyres>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { set { brokenUpOn } spent { amount } } entries { kind groupId amount } } }', { v: vehicle.id })
        const lines = vehicleTyres.entries.filter((e) => e.kind === 'PUNCTURE_REPAIRED')
        return [!!vehicleTyres.sets[0].set.brokenUpOn, lines.length, new Set(lines.map((l) => l.groupId)).size, vehicleTyres.sets[0].spent.map((s) => s.amount)]
      },
      { timeout: 60_000 },
    )
    .toEqual([true, 2, 1, [13_000]])
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
  await expect(summer.getByText('Changed · not synced')).toBeHidden()
})

test('replaces a tyre offline from its own dialog: shown done at once, sent when the server is back (#289)', async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  const set = (await graphql<{ addTyreSet: { sets: { set: { id: string } }[] } }>(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { sets { set { id } } } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })).addTyreSet.sets[0].set.id
  const corners = ['FRONT_LEFT', 'FRONT_RIGHT', 'REAR_LEFT', 'REAR_RIGHT']
  await graphql(page, 'mutation($i: BreakUpTyreSetInput!) { breakUpTyreSet(input: $i) { vehicleId } }', {
    i: { setId: set, day: day(30), tyres: corners.map((corner, n) => ({ id: crypto.randomUUID(), label: `S${n + 1}`, corner })) },
  })
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'tyres')
  const summer = page.getByRole('article', { name: 'Michelin Primacy 4' })
  await expect(summer).toBeVisible()

  await goOffline(page, context)
  await summer.getByRole('button', { name: /^Rear left: tyre S3,/ }).click()
  const tyre = page.getByRole('dialog', { name: 'Tyre S3' })
  await tyre.getByRole('button', { name: 'Replace this tyre' }).click()
  const replace = page.getByRole('dialog', { name: 'Replace this tyre' })
  await expect(replace.getByText(/^You are offline\./)).toBeVisible()
  await replace.getByRole('button', { name: 'Replace' }).click()
  await expect(replace).toBeHidden()
  await tyre.getByRole('button', { name: 'Close' }).click()
  await expect(summer.getByText('Changed · not synced')).toBeVisible()
  await expect(summer.getByRole('button', { name: /^Rear left: tyre S5,/ })).toBeVisible()
  await expectSoundLayout(page)

  await context.setOffline(false)
  type Tyres = { vehicleTyres: { sets: { tyres: { corner: string | null; tyre: { label: string; isRetired: boolean } }[] }[] } }
  await expect
    .poll(
      async () => {
        const { vehicleTyres } = await graphql<Tyres>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { tyres { corner tyre { label isRetired } } } } }', { v: vehicle.id })
        return vehicleTyres.sets[0].tyres.filter((t) => t.tyre.label === 'S3' || t.tyre.label === 'S5').map((t) => [t.tyre.label, t.tyre.isRetired, t.corner])
      },
      { timeout: 60_000 },
    )
    .toEqual([['S3', true, 'REAR_LEFT'], ['S5', false, 'REAR_LEFT']])
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
})

test('an expense with tyre details saved offline: shown on the Expenses tab and the tyre log, sent with its line when the server is back (#290)', async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'expenses')

  await goOffline(page, context)
  await page.getByRole('button', { name: 'Add expense' }).click()
  const add = page.getByRole('dialog', { name: 'Add expense' })
  await expect(add.getByText(/^You are offline\./)).toBeVisible()
  await add.getByLabel(/^Category/).fill('Tyres')
  const group = add.getByRole('group', { name: 'Tyre details' })
  await group.getByRole('combobox', { name: 'What was done' }).click()
  await page.getByRole('option', { name: 'Wheel balancing' }).click()
  await add.getByLabel('Amount').fill('12000')
  await add.getByRole('button', { name: 'Add expense' }).click()
  await expect(add).toBeHidden()
  const row = page.getByRole('row').filter({ hasText: 'Wheel balancing: Michelin Primacy 4' })
  await expect(row).toContainText('Tyre log')
  // Edited before it is sent: it opens as an expense the tyre log made, and its line follows the new amount.
  await expect(page.getByText('Saved on this device · syncs when online.')).toBeHidden({ timeout: 15_000 })
  await row.getByRole('button', { name: /^Edit the expense/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit expense' })
  await expect(edit.getByRole('group', { name: 'Tyre details' }).getByRole('combobox', { name: 'What was done' })).toContainText('Wheel balancing')
  await expect(edit.getByRole('switch', { name: 'Tyre details' })).toHaveCount(0)
  await edit.getByLabel('Amount').fill('12500')
  await edit.getByRole('button', { name: /^Save/ }).click()
  await expect(edit).toBeHidden()
  await page.getByRole('tab', { name: 'Tyres' }).click()
  await expect(page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Wheel balancing', 'Michelin Primacy 4') })).toContainText('12,500')
  await expectSoundLayout(page)

  await context.setOffline(false)
  type Tyres = { vehicleTyres: { entries: { kind: string; amount: number | null; expenseId: string | null }[] } }
  await expect
    .poll(
      async () => {
        const { vehicleTyres } = await graphql<Tyres>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { entries { kind amount expenseId } } }', { v: vehicle.id })
        return vehicleTyres.entries.filter((e) => e.kind === 'WHEEL_BALANCING').map((e) => [e.amount, !!e.expenseId])
      },
      { timeout: 60_000 },
    )
    .toEqual([[12_500, true]])
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
})

test('a visit with tyre details saved offline: its line on the tyre log at once, sent with its expense when the server is back (#290)', async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })
  await addDueRecurring(page, vehicle.id, 'Wheel balancing', 'Tyres')
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'recurring')
  await expect(page.getByRole('button', { name: 'Mark Wheel balancing as done' })).toBeVisible()

  await goOffline(page, context)
  await page.getByRole('button', { name: 'Mark Wheel balancing as done' }).click()
  const done = page.getByRole('dialog', { name: 'Mark as done: Wheel balancing' })
  const group = done.getByRole('group', { name: 'Tyre details' })
  await group.getByRole('combobox', { name: 'What was done' }).click()
  await page.getByRole('option', { name: 'Wheel balancing' }).click()
  await done.getByLabel('Amount (optional)').fill('9000')
  await done.getByRole('button', { name: 'Mark as done' }).click()
  await expect(done).toBeHidden()
  await page.getByRole('tab', { name: 'Tyres' }).click()
  await expect(page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Wheel balancing', 'Michelin Primacy 4') })).toContainText('9,000')
  await expectSoundLayout(page)

  await context.setOffline(false)
  type Tyres = { vehicleTyres: { entries: { kind: string; amount: number | null; expenseId: string | null }[] } }
  await expect
    .poll(
      async () => {
        const { vehicleTyres } = await graphql<Tyres>(page, 'query($v: UUID!) { vehicleTyres(vehicleId: $v) { entries { kind amount expenseId } } }', { v: vehicle.id })
        return vehicleTyres.entries.filter((e) => e.kind === 'WHEEL_BALANCING').map((e) => [e.amount, !!e.expenseId])
      },
      { timeout: 60_000 },
    )
    .toEqual([[9_000, true]])
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
})


test("a waiting visit edited on Waiting to sync without its tyre details: says and asks what goes of the changes made on its line, and nothing is parked once back (#330)", async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60) },
  })
  await addDueRecurring(page, vehicle.id, 'Wheel balancing', 'Tyres')
  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await openVehicle(page, vehicle.id, 'recurring')
  await expect(page.getByRole('button', { name: 'Mark Wheel balancing as done' })).toBeVisible()

  // Offline: the visit with its tyre details and an amount, then a note on the line it made.
  await goOffline(page, context)
  await page.getByRole('button', { name: 'Mark Wheel balancing as done' }).click()
  const done = page.getByRole('dialog', { name: 'Mark as done: Wheel balancing' })
  await done.getByRole('group', { name: 'Tyre details' }).getByRole('combobox', { name: 'What was done' }).click()
  await page.getByRole('option', { name: 'Wheel balancing' }).click()
  await done.getByLabel('Amount (optional)').fill('9000')
  await done.getByRole('button', { name: 'Mark as done' }).click()
  await expect(done).toBeHidden()
  await page.getByRole('tab', { name: 'Tyres' }).click()
  await page.getByRole('region', { name: 'Tyre log' }).getByRole('button', { name: tyreLogRow('Wheel balancing', 'Michelin Primacy 4') }).click()
  const entry = page.getByRole('dialog', { name: 'Edit entry' })
  await entry.getByLabel('Note').fill('Valves checked')
  await entry.getByRole('button', { name: 'Save' }).click()
  await expect(entry).toBeHidden()

  // Waiting to sync: the visit's tyre details switched off would leave the line's change behind. The dialog says so, Save asks.
  await page.getByRole('link', { name: '2 changes waiting to sync' }).first().click() // the top bar's; a desktop's navigation has one too
  await page.getByRole('button', { name: /^Edit the change: Marked as done/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit the change' })
  await edit.getByRole('switch', { name: 'Tyre details' }).click()
  await expect(edit.getByText(/^Saving also removes 1 change waiting on this device: Changed line in the tyre log/)).toBeVisible()
  await expectSoundLayout(page)
  await edit.getByRole('button', { name: 'Save the change' }).click()
  const ask = page.getByRole('alertdialog', { name: 'Remove this change too?' })
  await expect(ask).toContainText('It cannot be brought back.')
  await expectSoundLayout(page)
  await ask.getByRole('button', { name: 'Save and remove' }).click()
  await expect(page.getByText('The change is saved on this device; it is sent when the server can be reached.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Changed line in the tyre log' })).toBeHidden()

  // Back online: the visit's expense reaches the server without a line, and nothing is parked.
  await context.setOffline(false)
  type Server = { expenses: { amount: number | null }[]; vehicleTyres: { entries: { kind: string }[] } }
  await expect
    .poll(
      async () => {
        const data = await graphql<Server>(page, 'query($v: UUID!) { expenses(vehicleId: $v) { amount } vehicleTyres(vehicleId: $v) { entries { kind } } }', { v: vehicle.id })
        return [data.expenses.map((e) => e.amount), data.vehicleTyres.entries.filter((e) => e.kind === 'WHEEL_BALANCING').length]
      },
      { timeout: 60_000 },
    )
    .toEqual([[9_000], 0])
  expect((await graphql<{ parkedChanges: unknown[] }>(page, '{ parkedChanges { id } }')).parkedChanges).toEqual([])
})

test('a swap made offline from the home card hides its row at once, and reaches the server once it is back (#292)', async ({ page, context }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60), reminderMonth: 0 } })
  // Reminded from this month (the server's UTC one), so the row is there whatever day the test runs.
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(400), fitted: false, day: day(0), reminderMonth: new Date().getUTCMonth() + 1 } })

  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await page.goto('/')
  await pageLoaded(page)
  const card = page.getByRole('link', { name: `Open ${vehicle.name}` }).locator('xpath=ancestor::li[1]')
  await expect(card.getByText('Time to swap')).toBeVisible()

  await goOffline(page, context)
  await card.getByRole('button', { name: `Swap to Continental WinterContact on ${vehicle.name}` }).click()
  const swap = page.getByRole('dialog', { name: 'Swap tyres' })
  await expect(swap.getByText(/^You are offline\./)).toBeVisible()
  await swap.getByRole('button', { name: 'Swap tyres' }).click()
  await expect(swap).toBeHidden()
  await expect(page.getByText('Saved on this device · syncs when online.')).toBeVisible()
  await expect(card.getByText('Time to swap')).toBeHidden()
  await expectSoundLayout(page)

  await context.setOffline(false)
  await expect
    .poll(
      async () => {
        const data = await graphql<{ vehicleTyres: { sets: { onTheCar: boolean; set: { name: string } }[] } }>(
          page,
          'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { onTheCar set { name } } } }',
          { v: vehicle.id },
        )
        return data.vehicleTyres.sets.filter((s) => s.onTheCar).map((s) => s.set.name)
      },
      { timeout: 60_000 },
    )
    .toEqual(['Continental WinterContact'])
})

test('a period added offline in a set\'s History, on the car from yesterday, hides the swap row on the tab and the home card at once (#342)', async ({ page, context, isMobile }) => {
  test.setTimeout(120_000)
  await signInAsNewUser(page)
  const vehicle = await addVehicle(page)
  // Days as the server's UTC date; the period starts yesterday, never today, so the device never sees it as tomorrow.
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  await logRefueling(page, vehicle.id, { date: day(60), volume: 35, odometer: 1000 })
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { sets { set { id name } } } }'
  const set = { vehicleId: vehicle.id, size: null, madeWeek: null, madeYear: null, roughDistance: 0, replace: false }
  const added = await graphql<{ addTyreSet: { sets: { set: { id: string; name: string } }[] } }>(page, addSet,
    { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: false, day: day(60), reminderMonth: 0 } })
  const summer = added.addTyreSet.sets.find((s) => s.set.name === 'Michelin Primacy 4')!.set.id
  // The summer set was on the car until two days ago: a gap since, so a period of the winter set from yesterday fits.
  await graphql(page, 'mutation($i: AddTyreInstallationInput!) { addTyreInstallation(input: $i) { vehicleId } }', { i: { setId: summer, from: day(60), until: day(2), pairOneFront: null } })
  // Reminded from this month (the server's UTC one), so the row is there whatever day the test runs.
  await graphql(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(400), fitted: false, day: day(0), reminderMonth: new Date().getUTCMonth() + 1 } })

  await page.goto('/account')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Download now' }).click()
  await expect(page.getByText('Downloaded.')).toBeVisible({ timeout: 30_000 })
  await page.goto(`/vehicles/${vehicle.id}?tab=tyres`)
  await pageLoaded(page)
  await expect(page.getByText('Time to fit the winter tyres').first()).toBeVisible()

  await goOffline(page, context)
  const winter = page.getByRole('article', { name: 'Continental WinterContact' })
  await winter.getByRole('button', { name: 'History' }).click()
  const history = page.getByRole('dialog', { name: 'Continental WinterContact' })
  await history.getByRole('button', { name: 'Add an installation' }).click()
  const add = page.getByRole('dialog', { name: 'Add an installation' })
  await expect(add.getByText(/^You are offline\./)).toBeVisible()
  await typeDate(page, add.getByRole('group', { name: /First day on the car/ }), day(1)) // the day it came off left empty: on the car now
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(add).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(history).toBeHidden()
  await expect(page.getByText('Time to fit the winter tyres')).toHaveCount(0)

  // Home, in the app (a reload would need the server): the card's row is gone too.
  if (isMobile) await page.getByRole('button', { name: 'Show menu' }).click()
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  const card = page.getByRole('link', { name: `Open ${vehicle.name}` }).locator('xpath=ancestor::li[1]')
  await expect(card).toBeVisible()
  await expect(card.getByText('Time to swap')).toBeHidden()
  await expectSoundLayout(page)

  await context.setOffline(false)
  await expect
    .poll(
      async () => {
        const data = await graphql<{ vehicleTyres: { sets: { onTheCar: boolean; set: { name: string } }[] } }>(
          page,
          'query($v: UUID!) { vehicleTyres(vehicleId: $v) { sets { onTheCar set { name } } } }',
          { v: vehicle.id },
        )
        return data.vehicleTyres.sets.filter((s) => s.onTheCar).map((s) => s.set.name)
      },
      { timeout: 60_000 },
    )
    .toEqual(['Continental WinterContact'])
})
