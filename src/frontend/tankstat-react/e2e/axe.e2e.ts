import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/test.ts'
import { addVehicle, createUser, graphql, LAYOUT_VERSION, logRefueling, openVehicle, pageLoaded, signIn, signInAsNewUser } from './support/app.ts'
import { violations } from './support/axe.ts'

// axe in a real browser: what jsdom cannot judge (the colour contrast of the real styles, what is hidden after layout). The jsdom scans
// in tests/app/Accessibility*.integration.test.tsx stay; these add the pages as they are drawn, at both sizes.

test.beforeEach(async ({ page }) => signIn(page))

for (const [name, path] of [
  ['the home page', '/'],
  ['the Overview', '/admin'],
  ['the Server settings', '/admin/settings'],
  ['the Backups page', '/admin/backups'],
  ['the account page', '/account'],
  ['the People page', '/admin/people'],
] as const) {
  test(`${name} has no axe violations`, async ({ page }) => {
    await page.goto(path)
    await pageLoaded(page)
    expect(await violations(page)).toEqual([])
  })
}

test('a vehicle page and its add refuelling dialog have no axe violations', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await page.goto(`/vehicles/${vehicle.id}?tab=refuelings`)
  await pageLoaded(page)
  expect(await violations(page)).toEqual([])
  await page.getByRole('button', { name: 'Add refuelling' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Add refuelling' })
  await expect(dialog).toBeVisible()
  expect(await violations(page, '[role="dialog"]')).toEqual([])
})

test('the tyre swap reminder, on the Tyres tab and on the home card, has no axe violations (#292)', async ({ page }) => {
  // A winter set in storage reminded from the server's (UTC) month: due whatever day the test runs.
  const vehicle = await addVehicle(page)
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, name: 'Continental WinterContact', season: 'WINTER', since: '2022-11-19', fitted: false, day: new Date().toISOString().slice(0, 10), reminderMonth: new Date().getUTCMonth() + 1 },
  })
  await openVehicle(page, vehicle.id, 'tyres')
  await expect(page.getByText('Time to fit the winter tyres')).toBeVisible()
  expect(await violations(page)).toEqual([])

  await page.goto('/')
  await pageLoaded(page)
  // The shared user's other cars (the other size's run among them) may show a row too: this test's card is the one looked for.
  await expect(page.getByRole('link', { name: `Open ${vehicle.name}` }).locator('xpath=ancestor::li[1]').getByText('Time to swap')).toBeVisible()
  expect(await violations(page)).toEqual([])
})

test('the tyre timeline, with a gap, a swap handle and its Show menu open, has no axe violations (#332)', async ({ page }) => {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  const addSet = 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { sets { set { id name } } } }'
  const set = { vehicleId: vehicle.id, replace: false, reminderMonth: 0, fitted: false, day: day(0) } // no swap note above the card, whatever the month
  await graphql(page, addSet, { i: { ...set, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(900), roughDistance: 30_000 } })
  await graphql(page, addSet, { i: { ...set, name: 'Spare all-season', season: 'ALL_SEASON', since: day(400), roughDistance: 0 } })
  const sets = (await graphql<{ addTyreSet: { sets: { set: { id: string; name: string } }[] } }>(page, addSet, { i: { ...set, name: 'Continental WinterContact', season: 'WINTER', since: day(900), roughDistance: 0 } })).addTyreSet.sets
  const id = (name: string) => sets.find((s) => s.set.name === name)!.set.id
  const add = 'mutation($i: AddTyreInstallationInput!) { addTyreInstallation(input: $i) { vehicleId } }'
  const period = (name: string, from: number, until: number | null) => graphql(page, add, { i: { setId: id(name), from: day(from), until: until === null ? null : day(until) } })
  await period('Continental WinterContact', 300, 200)
  await period('Spare all-season', 200, 180) // a swap, then two weeks nobody recorded
  await period('Michelin Primacy 4', 166, null)
  await openVehicle(page, vehicle.id, 'tyres')
  const timeline = page.locator('[data-timeline]')
  await expect(timeline.getByRole('button', { name: /Move the swap$/ }).first()).toBeVisible()
  await timeline.getByRole('button', { name: 'Show' }).click()
  await expect(timeline.getByRole('checkbox', { name: 'Gaps' })).toBeVisible()
  expect(await violations(page)).toEqual([]) // the whole tab, the tyre log's rows included (#346)
})

// Label in Name (#346, WCAG 2.5.3): a button that has a label of its own must hold the words it shows, in the order it shows them. Only a
// real browser's axe finds it, and each language's texts have to satisfy it on their own.
type TyreSets = { sets: { set: { id: string; name: string }; tyres: { tyre: { id: string; label: string } }[] }[]; entries: { id: string; kind: string; tyreId: string | null }[] }
const TYRES = '{ sets { set { id name } tyres { tyre { id label } } } entries { id kind tyreId } }'

/** Shows the page in Hungarian from here on. */
async function inHungarian(page: Page) {
  await page.addInitScript(() => localStorage.setItem('tankstat.language', 'hu'))
  await page.reload()
  await pageLoaded(page)
  await expect(page.locator('html')).toHaveAttribute('lang', 'hu')
}

/**
 * Opens a dialog with the page scrolled to its top, the trigger clicked inside the page (a pointer would scroll to it). MUI's scroll lock
 * leaves a scrolled page's body shifted up, and axe then takes the dialog's content for clipped, so its rules would pass on nothing.
 */
async function openAtTop(page: Page, trigger: Locator) {
  await expect(trigger).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await trigger.evaluate((el: HTMLElement) => el.click())
  const dialog = page.getByRole('dialog').last()
  await expect(dialog).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  return dialog
}

/**
 * Two sets tracked tyre by tyre: the winter one on the car, its front left tyre (W5) with a name of its own; the summer one in storage, a
 * tyre of it retired. The log has lines with an amount, a reading, a note, a set's tyres, an amount shared beyond the row, and no set.
 */
async function brokenUpSets(page: Page) {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  await logRefueling(page, vehicle.id, { date: day(60), odometer: 150_000 })
  const run = async (field: string, type: string, i: Record<string, unknown>) =>
    (await graphql<{ result: TyreSets }>(page, `mutation($i: ${type}!) { result: ${field}(input: $i) ${TYRES} }`, { i })).result
  const fee = (amount: number, title: string) => ({ amount, currency: 'HUF', category: 'Tyres', title })
  const corners = (prefix: string) => ['FRONT_LEFT', 'FRONT_RIGHT', 'REAR_LEFT', 'REAR_RIGHT'].map((corner, n) => ({ label: `${prefix}${n + 1}`, corner }))
  const setId = (tyres: TyreSets, name: string) => tyres.sets.find((x) => x.set.name === name)!.set.id
  const tyreId = (tyres: TyreSets, label: string) => tyres.sets.flatMap((x) => x.tyres).find((x) => x.tyre.label === label)!.tyre.id
  const set = { vehicleId: vehicle.id, reminderMonth: 0, since: day(400) } // no swap note above the cards, whatever the month
  const add = (more: Record<string, unknown>) => run('addTyreSet', 'AddTyreSetInput', { ...set, ...more })
  const line = (more: Record<string, unknown>) => run('addTyreEntry', 'AddTyreEntryInput', { vehicleId: vehicle.id, ...more })

  const summer = setId(await add({ name: 'Michelin Primacy 4', season: 'SUMMER', fitted: true, day: day(60) }), 'Michelin Primacy 4')
  let tyres = await run('breakUpTyreSet', 'BreakUpTyreSetInput', { setId: summer, day: day(60), tyres: corners('S') })
  const [s1, s2, s3] = ['S1', 'S2', 'S3'].map((label) => tyreId(tyres, label))
  await line({ setId: summer, kind: 'PUNCTURE_REPAIRED', day: day(50), note: 'Nail in the tread', fee: fee(13_000, 'Puncture repaired'), tyres: [{ tyreId: s1 }, { tyreId: s2 }] })
  await run('replaceTyres', 'ReplaceTyresInput', { setId: summer, day: day(40), why: 'DAMAGED', tyres: [{ tyreId: s3, label: 'S5' }] })
  const winter = setId(await add({ name: 'Continental WinterContact', season: 'WINTER', fitted: false, day: day(30) }), 'Continental WinterContact')
  await run('swapTyres', 'SwapTyresInput', { vehicleId: vehicle.id, setId: winter, day: day(20), odometer: 152_300, note: 'At the garage' })
  await line({ setId: winter, kind: 'WHEEL_BALANCING', day: day(19), fee: fee(8_000, 'Wheel balancing') })
  await line({ setId: null, kind: 'STORAGE_FEE', day: day(18), fee: fee(6_000, 'Storage fee') })
  tyres = await run('breakUpTyreSet', 'BreakUpTyreSetInput', { setId: winter, day: day(20), tyres: corners('W') })
  const [w1, w2, w3] = ['W1', 'W2', 'W3'].map((label) => tyreId(tyres, label))
  tyres = await line({ setId: winter, kind: 'VALVE_REPLACED', day: day(15), fee: fee(4_000, 'Valve replaced'), tyres: [{ tyreId: w2 }, { tyreId: w3 }] })
  // A note on one of the two lines alone: a row of its own that shares its amount with the other.
  const valve = tyres.entries.find((e) => e.kind === 'VALVE_REPLACED' && e.tyreId === w2)!
  await run('updateTyreEntry', 'UpdateTyreEntryInput', { id: valve.id, setId: winter, kind: 'VALVE_REPLACED', day: day(15), note: 'Leaked', fee: fee(4_000, 'Valve replaced') })
  await run('replaceTyres', 'ReplaceTyresInput', { setId: winter, day: day(10), why: 'WORN', tyres: [{ tyreId: w1, label: 'W5', name: 'Pirelli P Zero' }] })
  return vehicle
}

test('the Tyres tab with sets tracked tyre by tyre, their retired tyres and a full tyre log has no axe violations, in English and Hungarian (#346)', async ({ page }) => {
  await signInAsNewUser(page)
  const vehicle = await brokenUpSets(page)
  await openVehicle(page, vehicle.id, 'tyres')
  const log = page.getByRole('region', { name: 'Tyre log' })
  await expect(log.getByText('Nail in the tread')).toBeVisible()
  await expect(log.getByText(/shared with W[23]/).first()).toBeVisible()
  await expect(page.getByRole('article', { name: 'Continental WinterContact' }).getByText('Pirelli P Zero')).toBeVisible()
  expect.soft(await violations(page)).toEqual([])
  await inHungarian(page)
  await expect(page.getByText('Pirelli P Zero').first()).toBeVisible()
  await expect(page.getByText('Nail in the tread')).toBeVisible()
  expect(await violations(page)).toEqual([])
})

test('the corner pickers of Add entry and Swap tyres on sets tracked tyre by tyre have no axe violations, in English and Hungarian (#346)', async ({ page }) => {
  await signInAsNewUser(page)
  const vehicle = await brokenUpSets(page)
  await openVehicle(page, vehicle.id, 'tyres')
  const scan = async (words: { add: string; whole: string; swapTo: string; where: string }) => {
    const add = await openAtTop(page, page.getByRole('button', { name: words.add }))
    await add.getByRole('checkbox', { name: words.whole }).click()
    await expect(add.getByRole('button', { name: /W5/ })).toBeVisible()
    expect.soft(await violations(page, '[role="dialog"]')).toEqual([])
    await page.keyboard.press('Escape')
    await expect(add).toBeHidden()
    const swap = await openAtTop(page, page.getByRole('article', { name: 'Michelin Primacy 4' }).getByRole('button', { name: words.swapTo }))
    await expect(swap.getByRole('group', { name: words.where }).getByRole('button', { name: /S5/ })).toBeVisible()
    expect.soft(await violations(page, '[role="dialog"]')).toEqual([])
    await page.keyboard.press('Escape')
    await expect(swap).toBeHidden()
  }
  await scan({ add: 'Add entry', whole: 'The whole set', swapTo: 'Swap to this set', where: 'Where each tyre goes' })
  await inHungarian(page)
  await scan({ add: 'Bejegyzés hozzáadása', whole: 'Az egész szettre', swapTo: 'Csere erre a szettre', where: 'Hová kerülnek a gumik' })
})

test('an empty corner that a picked tyre can take, in the picker Swap tyres and Change positions share, has no axe violations, in English and Hungarian (#346)', async ({ page }) => {
  await signInAsNewUser(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  const { result } = await graphql<{ result: TyreSets }>(page, `mutation($i: AddTyreSetInput!) { result: addTyreSet(input: $i) ${TYRES} }`, {
    i: { vehicleId: vehicle.id, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60), reminderMonth: 0 },
  })
  const corners = ['FRONT_LEFT', 'FRONT_RIGHT', 'REAR_LEFT', null] // S4's is not recorded
  await graphql(page, 'mutation($i: BreakUpTyreSetInput!) { breakUpTyreSet(input: $i) { vehicleId } }', {
    i: { setId: result.sets[0].set.id, day: day(60), tyres: corners.map((corner, n) => ({ label: `S${n + 1}`, corner })) },
  })
  await openVehicle(page, vehicle.id, 'tyres')
  const scan = async (words: { open: string; where: string; here: string }) => {
    const dialog = await openAtTop(page, page.getByRole('article', { name: 'Michelin Primacy 4' }).getByRole('button', { name: words.open }))
    const where = dialog.getByRole('group', { name: words.where })
    await where.getByRole('button', { name: /S4/ }).click()
    await expect(where.getByText(words.here, { exact: true }).first()).toBeVisible()
    expect.soft(await violations(page, '[role="dialog"]')).toEqual([])
  }
  await scan({ open: 'Change positions', where: 'Where each tyre goes', here: 'Put S4 here' })
  await inHungarian(page)
  await scan({ open: 'Helycsere', where: 'Hová kerülnek a gumik', here: 'S4 ide' })
})

test('the corner pickers of Add entry and Replace tyres on a whole set have no axe violations, in English and Hungarian (#346)', async ({ page }) => {
  await signInAsNewUser(page)
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
  const vehicle = await addVehicle(page)
  await graphql(page, 'mutation($i: AddTyreSetInput!) { addTyreSet(input: $i) { vehicleId } }', {
    i: { vehicleId: vehicle.id, name: 'Michelin Primacy 4', season: 'SUMMER', since: day(400), fitted: true, day: day(60), reminderMonth: 0 },
  })
  await openVehicle(page, vehicle.id, 'tyres')
  const scan = async (words: { add: string; whole: string; history: string; replace: string; front: RegExp }) => {
    const add = await openAtTop(page, page.getByRole('button', { name: words.add }))
    await add.getByRole('checkbox', { name: words.whole }).click()
    await expect(add.getByRole('button', { name: words.front })).toBeVisible()
    expect.soft(await violations(page, '[role="dialog"]')).toEqual([])
    await add.getByRole('textbox', { name: words.front }).fill('') // its label emptied: the corner alone
    expect.soft(await violations(page, '[role="dialog"]')).toEqual([])
    await page.keyboard.press('Escape')
    await expect(add).toBeHidden()
    const history = await openAtTop(page, page.getByRole('article', { name: 'Michelin Primacy 4' }).getByRole('button', { name: words.history }))
    const replace = await openAtTop(page, history.getByRole('button', { name: words.replace }))
    await expect(replace.getByRole('button', { name: words.front })).toBeVisible()
    expect.soft(await violations(page, '[role="dialog"]')).toEqual([])
  }
  await scan({ add: 'Add entry', whole: 'The whole set', history: 'History', replace: 'Replace tyres', front: /front left/i })
  await inHungarian(page)
  await scan({ add: 'Bejegyzés hozzáadása', whole: 'Az egész szettre', history: 'Előzmények', replace: 'Gumik pótlása', front: /bal első/i })
})

test('a vehicle\'s dashboard, shown and being arranged, has no axe violations', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await page.goto(`/vehicles/${vehicle.id}`)
  await pageLoaded(page)
  await expect(page.getByRole('heading', { name: 'Monthly costs' })).toBeVisible()
  expect(await violations(page)).toEqual([])
  await page.getByRole('button', { name: 'Customize' }).click()
  await expect(page.getByRole('button', { name: 'Save dashboard' })).toBeVisible()
  expect(await violations(page)).toEqual([])
  await page.getByRole('button', { name: 'Add widget' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add widget' })
  await expect(dialog).toBeVisible()
  await expect(page.locator('.MuiDialog-container')).toHaveCSS('opacity', '1') // faded in: axe reads the colours as they are drawn
  expect(await violations(page, '[role="dialog"]')).toEqual([])
  // The builder (#275): a key figure from scratch, then as a chart.
  await dialog.getByRole('button', { name: /^From scratch/ }).click()
  await expect(dialog.getByRole('combobox', { name: 'What it shows' })).toBeVisible()
  expect(await violations(page, '[role="dialog"]')).toEqual([])
  await dialog.locator('label', { hasText: /^Chart$/ }).click()
  await expect(dialog.getByRole('combobox', { name: 'What to measure' })).toBeVisible()
  expect(await violations(page, '[role="dialog"]')).toEqual([])
})

// #319: a part that fades in inside the scanned one is waited for. The builder's period panel fades in (`tk-fade`); stretched to 3 s
// here, a scan right after *From scratch* would measure its text dimmed (a contrast violation) unless the scan waits for it to end.
test('a scan waits for what fades in inside the part it scans (#319)', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await page.goto(`/vehicles/${vehicle.id}`)
  await pageLoaded(page)
  await expect(page.getByRole('heading', { name: 'Monthly costs' })).toBeVisible()
  await page.getByRole('button', { name: 'Customize' }).click()
  await expect(page.getByRole('button', { name: 'Save dashboard' })).toBeVisible()
  await page.getByRole('button', { name: 'Add widget' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add widget' })
  await expect(dialog).toBeVisible()
  await expect(page.locator('.MuiDialog-container')).toHaveCSS('opacity', '1')
  // The fade stretched; and an animation that never ends (as a spinner's) on the dialog's title, which the scan must not wait for.
  await page.addStyleTag({ content: '.tk-fade { animation-duration: 3s !important; } @keyframes zz-endless { to { transform: none; } } [role="dialog"] h2 { animation: zz-endless 1s linear infinite; }' })
  await dialog.getByRole('button', { name: /^From scratch/ }).click()
  await expect(dialog.getByRole('combobox', { name: 'What it shows' })).toBeVisible()
  const fading = () => page.evaluate(() => document.getAnimations().some((a) => (a as CSSAnimation).animationName === 'tk-fade' && a.playState === 'running'
    && ((a.effect as KeyframeEffect).target as Element).closest('[role="dialog"]') !== null))
  expect(await fading()).toBe(true) // the panel is still fading in when the scan is asked for
  expect(await violations(page, '[role="dialog"]')).toEqual([])
  // The scan ran only once it had faded in: a desktop's axe does not judge the dimmed pick, so this says it at both sizes.
  expect(await fading()).toBe(false)
})

// The solid fills (#235): a primary button under the pointer, and a red confirmation at rest and under it, in both schemes; a hover is
// a pointer's, so on a desktop only. Each scan waits for the fill to be the hover's (MUI's 250 ms transition), as it is drawn.
for (const scheme of ['dark', 'light'] as const) {
  test(`a hovered primary button, a red confirmation and the bell's badge reach 4.5:1, ${scheme}`, async ({ page, request, isMobile }) => {
    test.skip(isMobile, 'a hover is a pointer\'s')
    if (scheme === 'light') await page.addInitScript(() => localStorage.setItem('tankstat.colorMode', 'light'))
    // A user of its own, whom someone else grants access to their vehicle: the bell then has an unread count.
    const me = await signInAsNewUser(page)
    const owner = await createUser()
    await signIn(request, owner)
    const theirs = await addVehicle(request)
    await graphql(request, 'mutation($i: SetLogAccessInput!) { setVehicleLogAccess(input: $i) }', { i: { vehicleId: theirs.id, userId: me.id, level: 'EDIT' } })
    const vehicle = await addVehicle(page)
    await page.goto('/')
    await pageLoaded(page)
    // The fills are the same in both schemes, so only the class tells that the scheme asked for is the one drawn.
    await expect(page.locator('html')).toHaveClass(scheme === 'light' ? /\blight\b/ : /\bdark\b/)
    // The badge is aria-hidden, so axe skips it: its fill is checked as drawn, the red's solid one (white on it is 4.88:1).
    await expect(page.getByRole('button', { name: /^Notifications, \d+ unread$/ })).toBeVisible()
    await expect(page.locator('.MuiBadge-badge')).toHaveCSS('background-color', 'rgb(202, 63, 68)')
    // The add vehicle dialog's submit is a contained primary button (the toolbar's own is a soft one).
    await page.getByRole('button', { name: 'Add vehicle' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add vehicle' })
    await dialog.getByLabel('Name').fill('Hovered')
    const add = dialog.getByRole('button', { name: 'Add vehicle' })
    await add.hover()
    await expect(add).toHaveCSS('background-color', 'rgb(56, 89, 199)') // the primary's solid hover, #3859c7
    expect(await violations(page, '[role="dialog"]')).toEqual([])
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()

    await openVehicle(page, vehicle.id, 'details')
    await page.getByRole('region', { name: 'Delete this vehicle' }).getByRole('button', { name: 'Move to trash' }).click()
    const confirm = page.getByRole('alertdialog', { name: `Move ${vehicle.name} to the trash?` }).getByRole('button', { name: 'Move to trash' })
    await page.mouse.move(0, 0)
    await expect(confirm).toHaveCSS('background-color', 'rgb(202, 63, 68)') // the red's solid fill, #ca3f44
    expect(await violations(page, '[role="alertdialog"]')).toEqual([])
    await confirm.hover()
    await expect(confirm).toHaveCSS('background-color', 'rgb(183, 58, 62)') // and its hover, #b73a3e
    expect(await violations(page, '[role="alertdialog"]')).toEqual([])
  })
}

test('a trend tile\'s period popover has no axe violations (#230)', async ({ page }) => {
  const vehicle = await addVehicle(page)
  await graphql(page, 'mutation($i: SaveDashboardLayoutInput!) { saveDashboardLayout(input: $i) }', {
    i: { vehicleId: vehicle.id, personal: false, tiles: [{ id: 'spendingTrend', x: 0, y: 0, w: 1, h: 4, pinned: false }], hidden: [], layoutVersion: LAYOUT_VERSION }, // refused without (#273)
  })
  await page.goto(`/vehicles/${vehicle.id}`)
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Customize' }).click() // the chip is on the tile's strip while arranging (#260)
  await page.getByRole('button', { name: 'Spending period: 12 full months. Change it' }).click()
  const popover = page.getByRole('dialog', { name: 'Period of Spending' })
  await expect(popover.getByTestId('trend-timeline')).toBeVisible()
  expect(await violations(page, '[role="dialog"]')).toEqual([])
  await popover.getByRole('tab', { name: 'Last' }).click()
  await expect(popover.getByRole('switch', { name: 'Whole weeks, Monday to Sunday' })).toBeVisible()
  expect(await violations(page, '[role="dialog"]')).toEqual([])
})

test('the add vehicle dialog has no axe violations', async ({ page }) => {
  await page.goto('/')
  await pageLoaded(page)
  await page.getByRole('button', { name: 'Add vehicle' }).first().click()
  await expect(page.getByRole('dialog', { name: 'Add vehicle' })).toBeVisible()
  expect(await violations(page, '[role="dialog"]')).toEqual([])
})
