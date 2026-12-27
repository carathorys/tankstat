import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { NotificationKind } from '../../src/gql/generated.ts'
import { useNotificationText } from '../../src/notifications/useNotificationText.ts'
import { fakeNotification } from '../support/mocks.tsx'

const describeNotification = renderHook(() => useNotificationText()).result.current

const say = (kind: NotificationKind, args: Record<string, string>, over: Parameters<typeof fakeNotification>[0] = {}) =>
  describeNotification(fakeNotification({ kind, args: Object.entries(args).map(([name, value]) => ({ name, value })), ...over }))

const people = { actorName: 'Root', userName: 'Bob', vehicleName: 'Family car' }

it('words access changes with the level they gave, and leads to the vehicle while there is access', () => {
  expect(say('LOG_ACCESS_CHANGED', { ...people, level: 'DELETE' })).toEqual({
    text: 'Root gave you access to the logs of Family car: Add, change and delete logs permanently.',
    href: '/vehicles/v1',
  })
  expect(say('LOG_ACCESS_CHANGED', { ...people, level: 'NONE' })).toEqual({ text: 'Root removed your access to the logs of Family car.', href: null })
  expect(say('VEHICLE_SHARED', { ...people, level: 'EDIT' }).text).toBe('Root gave Bob access to the logs of Family car: Add and change logs.')
  expect(say('VEHICLE_SHARED', { ...people, level: 'NONE' }).text).toBe('Root removed the access of Bob to the logs of Family car.')
  expect(say('DATA_ACCESS_CHANGED', { ...people, level: 'VIEW' }, { context: null }).text).toBe('Root let you access everything Bob owns: view.')
  expect(say('DATA_ACCESS_CHANGED', { ...people, level: 'NONE' }, { context: null }).text).toBe('Root removed your access to the data of Bob.')
  expect(say('DATA_SHARED', { ...people, level: 'EDIT' }, { context: null })).toEqual({ text: 'Root let Bob access everything you own: view and edit.', href: null })
  expect(say('DATA_SHARED', { ...people, level: 'NONE' }, { context: null }).text).toBe('Root removed the access of Bob to your data.')
  expect(say('DEFAULT_ACCESS_CHANGED', { actorName: 'Root', level: 'VIEW' }, { context: null }).text).toBe("Root changed what everyone may do with other users' data: view.")
})

it('says how many changes were folded into one notification', () => {
  expect(say('LOG_ACCESS_CHANGED', { ...people, level: 'EDIT' }, { count: 3 }).text).toBe('Root gave you access to the logs of Family car: Add and change logs. (3 changes)')
})

it('leads due schedules to the vehicle\'s recurring tab', () => {
  const args = { title: 'Oil change', vehicleName: 'Family car' }
  expect(say('RECURRING_DUE_SOON', args)).toEqual({ text: 'Oil change on Family car is due soon.', href: '/vehicles/v1?tab=recurring' })
  expect(say('RECURRING_OVERDUE', args).text).toBe('Oil change on Family car is overdue.')
})

it('counts what was too much to list', () => {
  expect(say('MORE_ACTIVITY', {}, { count: 1, context: null })).toEqual({ text: 'There was 1 more change, too many to list one by one.', href: null })
  expect(say('MORE_ACTIVITY', {}, { count: 7, context: null }).text).toBe('There were 7 more changes, too many to list one by one.')
})

it('tells what a photo filled in or left out, and leads to the right tab of the vehicle', () => {
  const log = { vehicleName: 'Family car', date: '2026-09-30' }
  expect(say('LOG_FILLED_FROM_PHOTO', { ...log, values: 'ODOMETER' }, { subject: { type: 'REFUELING', id: 'r1' } })).toEqual({
    text: 'The photo of the Sep 30, 2026 refuelling of Family car filled in: odometer. Check it.',
    href: '/vehicles/v1?tab=refuelings',
  })
  expect(say('LOG_NOT_FILLED', { ...log, values: 'VOLUME,TOTAL' }, { subject: { type: 'REFUELING', id: 'r1' } }).text).toBe(
    'The photos of the Sep 30, 2026 refuelling of Family car did not show: volume and total. Fill it in.',
  )
  expect(say('LOG_FILLED_FROM_PHOTO', { ...log, title: 'Service', values: 'TOTAL,ODOMETER' }, { subject: { type: 'EXPENSE', id: 'e1' } })).toEqual({
    text: 'The photo of Service (Sep 30, 2026, Family car) filled in: total and odometer. Check it.',
    href: '/vehicles/v1?tab=expenses',
  })
})

it('tells what change could not be applied and why, in the words of the refusal, and leads to Waiting to sync', () => {
  const parked = { change: 'LOG_REFUELING', vehicleName: 'Family car', submitterName: 'Bob', reason: 'odometer.belowPrevious', reasonArgs: '{"previous":"12,000 km","date":"Sep 30, 2026"}' }
  expect(say('SYNC_CHANGE_PARKED', parked, { subject: { type: 'SYNC_CHANGE', id: 'c1' } })).toEqual({
    text: 'New refuelling of Family car, sent by Bob, could not be applied: The odometer cannot be lower than 12,000 km, the reading on Sep 30, 2026. Decide about it on Waiting to sync.',
    href: '/sync',
  })
})

it('leaves out values it does not know and a missing date, and leads nowhere without a vehicle', () => {
  expect(say('LOG_NOT_FILLED', { vehicleName: 'Family car', values: 'VOLUME,COLOUR' }, { subject: { type: 'REFUELING', id: 'r1' }, context: null })).toEqual({
    text: 'The photos of the  refuelling of Family car did not show: volume. Fill it in.',
    href: null,
  })
  expect(say('LOG_NOT_FILLED', { vehicleName: 'Family car' }, { subject: { type: 'REFUELING', id: 'r1' } }).text).toBe(
    'The photos of the  refuelling of Family car did not show: . Fill it in.',
  )
})

it('shows the key of a refusal it cannot word, and does not trip over arguments it cannot read', () => {
  const parked = { vehicleName: 'Family car', reason: 'brand.newReason' }
  expect(say('SYNC_CHANGE_PARKED', parked, { subject: { type: 'SYNC_CHANGE', id: 'c1' } }).text).toBe(
    ' of Family car, sent by , could not be applied: brand.newReason Decide about it on Waiting to sync.',
  )
  expect(say('SYNC_CHANGE_PARKED', { ...parked, change: 'SOMETHING_NEW', reason: 'sync.versionMismatch', reasonArgs: '{not json' }).text).toBe(
    ' of Family car, sent by , could not be applied: It was changed meanwhile by someone else (or on another device), so this change was not applied. Decide about it on Waiting to sync.',
  )
  expect(say('SYNC_CHANGE_PARKED', { vehicleName: 'Family car', change: 'LOG_REFUELING', submitterName: 'Bob' }).text).toBe(
    'New refuelling of Family car, sent by Bob, could not be applied:  Decide about it on Waiting to sync.',
  )
})

it('says which tyres to fit, on which car, and leads to its Tyres tab (#292)', () => {
  const swap = say('TYRE_SWAP_DUE', { set: 'Continental WinterContact', season: 'WINTER', vehicleName: 'Family car' }, { subject: { type: 'TYRE_SET', id: 's2' } })
  expect(swap).toEqual({ text: 'Time to fit the winter tyres: Continental WinterContact on Family car is in storage, and its month has come.', href: '/vehicles/v1?tab=tyres' })
  expect(say('TYRE_SWAP_DUE', { set: 'Nokian', season: 'ALL_SEASON', vehicleName: 'Family car' }).text).toMatch(/^Time to fit the all-season tyres: Nokian/)
})

it('tells the administrators which backup failed and why, and leads to the Backups page', () => {
  const startedAt = '2027-01-10T02:00:00.0000000+00:00'
  // When, in this machine's time zone, as the app shows it: the day itself depends on the zone.
  const when = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(startedAt))
  const failed = say('BACKUP_FAILED', { error: 'backup.failed', startedAt }, { subject: { type: 'INSTANCE', id: '00000000-0000-0000-0000-000000000000' }, context: null })

  expect(failed.href).toBe('/admin/backups')
  expect(failed.text).toBe(`The backup of ${when} failed: an unexpected error (the server log says more)`)
  // The values of the reason go along, and a reason worded as a sentence ends as one.
  expect(say('BACKUP_FAILED', { error: 'backup.databaseNewer', errorArgs: '{"migration":"AddSomethingNew"}', startedAt }).text).toBe(
    `The backup of ${when} failed: The database was migrated by a newer release of Tankstat (AddSomethingNew); back it up with that release.`,
  )
  // A reason it has no words for is shown as it came.
  expect(say('BACKUP_FAILED', { error: 'backup.somethingNew', startedAt }).text).toBe(`The backup of ${when} failed: backup.somethingNew`)
})

it('words an import from a backup for its starter and for the administrators, and leads to its report', () => {
  const run = { subject: { type: 'IMPORT_RUN' as const, id: 'run1' }, context: null }
  expect(say('IMPORT_FINISHED', { count: '2', names: 'Octavia, Fabia', refused: '3' }, run)).toEqual({
    text: 'Your import finished: 2 cars (Octavia, Fabia). 3 entries could not be saved.',
    href: '/import?run=run1',
  })
  expect(say('IMPORT_FINISHED', { count: '1', names: 'Octavia', refused: '0' }, run).text).toBe('Your import finished: 1 car (Octavia). 0 entries could not be saved.')
  expect(say('IMPORT_NOT_FINISHED', { reason: 'TimedOut' }, run)).toEqual({ text: 'Your import did not finish: nothing was imported.', href: '/import?run=run1' })
  expect(say('IMPORT_CANCELLED', { actor: 'Root' }, run).text).toBe('Root cancelled your import: nothing was imported.')
  expect(say('CARS_IMPORTED', { actor: 'Bob', count: '2', names: 'Octavia, Fabia' }, run)).toEqual({ text: 'Bob imported 2 cars from a backup: Octavia, Fabia.', href: null })
})

it('words an export for the person who made it, and for the administrators (#341)', () => {
  const export_ = { subject: { type: 'EXPORT' as const, id: 'e1' }, context: null }
  const ready = say('EXPORT_READY', { count: '2', bytes: '1500000', keptUntil: '2026-11-18T10:00:00Z' }, export_)
  expect(ready.href).toBe('/import?tab=export')
  expect(ready.text).toMatch(/^Your export is ready: 2 cars, 1\.5 MB\. It is kept until .+\.$/)
  expect(say('EXPORT_READY', { count: '1', bytes: '900', keptUntil: '2026-11-18T10:00:00Z' }, export_).text).toMatch(/^Your export is ready: 1 car, 900 byte/)
  expect(say('EXPORT_FAILED', { reason: 'export.failed' }, export_)).toEqual({ text: 'Your export could not be built. Nothing was kept.', href: '/import?tab=export' })
  expect(say('CARS_EXPORTED', { actor: 'Anna', count: '1', names: 'Golf' }, export_)).toEqual({ text: 'Anna exported 1 car: Golf.', href: null })
})

it("words a partial restore for the administrator who ran it, the other administrators, and each car's owner and sharers (#340)", () => {
  const run = { subject: { type: 'IMPORT_RUN' as const, id: 'run1' }, context: null }
  expect(say('RESTORE_FINISHED', { count: '2', names: 'Golf, Polo', refused: '0' }, run)).toEqual({
    text: 'Your restore finished: 2 cars (Golf, Polo). 0 entries could not be saved.',
    href: '/admin/backups/restore?run=run1',
  })
  expect(say('RESTORE_NOT_FINISHED', { reason: 'Failed' }, run)).toEqual({ text: 'Your restore did not finish: nothing was restored.', href: '/admin/backups/restore?run=run1' })
  expect(say('RESTORE_CANCELLED', { actor: 'Eve' }, run).text).toBe('Eve cancelled your restore: nothing was restored.')
  // Done with sign-in off, nobody is named (#349).
  expect(say('RESTORE_CANCELLED', {}, run).text).toBe('Someone cancelled your restore: nothing was restored.')
  expect(say('CARS_RESTORED', { actor: 'Ada', count: '2', names: 'Golf, Polo', date: '2026-11-03' }, run).text).toMatch(/^Ada restored 2 cars from the backup of .*2026.*: Golf, Polo\.$/)
  const car = { subject: { type: 'VEHICLE' as const, id: 'golf' }, context: null }
  const back = say('CAR_RESTORED', { actor: 'Ada', vehicleName: 'Golf', date: '2026-11-03', how: 'back', count: '3', kinds: '' }, car)
  expect(back.href).toBe('/vehicles/golf')
  expect(back.text).toMatch(/^Ada restored Golf from the backup of .*: 3 entries came back\.$/)
  expect(say('CAR_RESTORED', { actor: 'Ada', vehicleName: 'Golf', date: '2026-11-03', how: 'replaced', count: '2', kinds: 'refueling,expense' }, car).text).toMatch(
    /: 2 refuellings and expenses were replaced by the backup's\.$/,
  )
  expect(say('CAR_RESTORED', { actor: 'Ada', vehicleName: 'Polo', date: '2026-11-03', how: 'again', count: '1', kinds: '' }, car).text).toMatch(/^Ada restored Polo from the backup of .*\. It is yours again\.$/)
  // Only a set, a chart, the picture or a dashboard came: said without a count.
  expect(say('CAR_RESTORED', { actor: 'Ada', vehicleName: 'Golf', date: '2026-11-03', how: 'changed', count: '0', kinds: '' }, car).text).toMatch(/^Ada restored Golf from the backup of [^:]*\.$/)
})

it('says plainly that something happened it cannot describe yet, without a link, instead of breaking the list', () => {
  // A kind of a newer server, while this tab still runs the release before it.
  expect(say('SOMETHING_NEWER' as NotificationKind, {}, { context: null })).toEqual({
    text: 'Something happened that this version of the app cannot describe yet: reload the page to see it.',
    href: null,
  })
})
