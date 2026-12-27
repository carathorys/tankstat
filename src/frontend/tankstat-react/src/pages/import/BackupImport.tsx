import { useApolloClient, useMutation, useQuery } from '@apollo/client/react'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import LinearProgress from '@mui/material/LinearProgress'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useEffect, useId, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Loading } from '../../components/Loading.tsx'
import { Segmented } from '../../components/Segmented.tsx'
import {
  BackupImportCarsDocument,
  BackupImportReviewDocument,
  CancelImportRunDocument,
  ImportRunDocument,
  StartBackupImportDocument,
  VehicleDefaultsDocument,
  type BackupImportCarsQuery,
  type DistanceUnit,
  type ImportRunFieldsFragment,
  type RefusedEntryPolicy,
  type VolumeUnit,
} from '../../gql/generated.ts'
import { useKeyText } from '../../i18n/errors.ts'
import { useFormat } from '../../i18n/format.ts'
import { validLocale } from '../../i18n/locale.ts'
import { ErrorMessage, SuccessMessage } from '../../messages.tsx'
import { BackupFileStep } from './BackupFileStep.tsx'
import { KindsDisclosure, ReplaceConfirmations, type Replacement } from './BackupKinds.tsx'
import { defaultKinds, defaultMedia, defaultTyres, kindsInput, mediaInput, nothingChosen, tyresInput, type MediaChoice, replaces, useKindLine, type CarReview, type Kind, type Kinds, type TyreChoice } from './backupKinds.ts'
import { active, useImportTranslation, useRestoreMode } from './importMode.ts'

export type BackupStep = 'file' | 'cars' | 'review' | 'done'

/** How often a run that goes or waits is asked about. */
export const RUN_POLL_MS = 2000

type Offers = BackupImportCarsQuery['backupImportCars']
type Offer = Offers['cars'][number]

/** What the person chose for a car of the file: whether it comes, as a new car or into one of their own, and what a refused entry does. */
interface Choice {
  picked: boolean
  asNew: boolean
  target: string | null
  policy: RefusedEntryPolicy
  /** What comes of each kind (#338); only the missing unless the person chose otherwise. */
  kinds: Kinds
  /** Its tyres (#339): every new set unless unticked, and the lines of no set. */
  tyres: TyreChoice
  /** Its photos, picture, charts and dashboard (#339). */
  media: MediaChoice
}


/**
 * Importing cars from a Tankstat backup or export (#337), the steps after the source is chosen: the file (#336's step), the cars,
 * the review, then the run (waiting in line, running, its report or why nothing came in). The page owns the stepper and tells this
 * which step shows; a run found going or waiting when the page opens, or a report opened from its notification, comes in as `run`.
 */
export function BackupImport({
  step,
  onStep,
  run: found,
  onAnother,
  pollMs = RUN_POLL_MS,
}: {
  step: BackupStep
  onStep: (step: BackupStep) => void
  run?: ImportRunFieldsFragment
  onAnother: () => void
  pollMs?: number
}) {
  const [token, setToken] = useState<string | undefined>(found?.fileToken ?? undefined)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [run, setRun] = useState<ImportRunFieldsFragment | undefined>(found)

  if (run && (step === 'review' || step === 'done')) {
    return (
      <RunView
        run={run}
        pollMs={pollMs}
        onChange={(next) => {
          setRun(next)
          if (!active(next)) onStep('done')
        }}
        onBackToReview={
          run.fileToken
            ? () => {
                setToken(run.fileToken ?? undefined)
                setRun(undefined)
                // The choices are this page's own: a run found when the page opened (or by its link) left none here, so the cars are picked again.
                onStep(toInput(choices).length > 0 ? 'review' : 'cars')
              }
            : undefined
        }
        onAnother={() => {
          // The run is over with: the next file's review must not show this one's report.
          setRun(undefined)
          setToken(undefined)
          setChoices({})
          onAnother()
        }}
      />
    )
  }
  if (step === 'file' || !token) {
    return (
      <BackupFileStep
        onOpened={(opened) => {
          setToken(opened)
          setChoices({})
          onStep('cars')
        }}
      />
    )
  }
  if (step === 'cars') return <CarsStep token={token} choices={choices} onChoices={setChoices} onBack={() => onStep('file')} onNext={() => onStep('review')} />
  return (
    <ReviewStep
      token={token}
      choices={choices}
      onChoices={setChoices}
      onBack={() => onStep('cars')}
      onStarted={(started) => {
        setRun(started)
        if (!active(started)) onStep('done')
      }}
    />
  )
}

/** A car's units in short words ("km, L"). */
function useUnits() {
  const { t } = useImportTranslation()
  return (distance: DistanceUnit, volume: VolumeUnit) => `${t(`units.distanceShort.${distance}`)}, ${t(`units.volumeShort.${volume}`)}`
}

/** The choices as the server takes them: the picked cars, each new or into its target, with its kinds' choices and (for a Replace all) the typed name. */
const toInput = (choices: Record<string, Choice>, names: Record<string, string> = {}) =>
  Object.entries(choices)
    .filter(([, c]) => c.picked)
    .map(([carId, c]) => ({ carId, targetVehicleId: c.asNew ? null : c.target, policy: c.policy, ...kindsInput(c.kinds, c.asNew), tyres: tyresInput(c.tyres), media: mediaInput(c.media), confirmedName: names[carId] }))

// ---- 2. the cars ---------------------------------------------------------------------------------------------

function CarsStep({
  token,
  choices,
  onChoices,
  onBack,
  onNext,
}: {
  token: string
  choices: Record<string, Choice>
  onChoices: (next: Record<string, Choice>) => void
  onBack: () => void
  onNext: () => void
}) {
  const { t } = useImportTranslation()
  const { date } = useFormat()
  const unitsOf = useUnits()
  const offers = useQuery(BackupImportCarsDocument, { variables: { token }, fetchPolicy: 'network-only' })
  const defaults = useQuery(VehicleDefaultsDocument)
  const data = offers.data?.backupImportCars

  if (offers.error) return <ErrorMessage error={offers.error} />
  if (!data) return <Loading />

  // A car the person has not touched yet: not picked; once picked, the app's match if it has one, else a new car.
  const choiceOf = (offer: Offer): Choice =>
    choices[offer.car.id] ?? { picked: false, asNew: offer.suggestedTargetId == null, target: offer.suggestedTargetId ?? null, policy: 'IMPORT_THE_REST', kinds: defaultKinds(), tyres: defaultTyres(), media: defaultMedia() }
  const set = (offer: Offer, change: Partial<Choice>) => onChoices({ ...choices, [offer.car.id]: { ...choiceOf(offer), ...change } })
  const picked = data.cars.filter((o) => choiceOf(o).picked)
  const problemOf = (offer: Offer): string | null => {
    const choice = choiceOf(offer)
    if (!choice.picked) return null
    if (choice.asNew) return nothingChosen(choice.kinds, choice.tyres) ? t('errors.import.nothingChosen', { car: offer.car.name }) : null
    const target = data.targets.find((v) => v.id === choice.target)
    if (!target) return t('import.cars.neither')
    if (target.distanceUnit !== offer.car.distanceUnit || target.volumeUnit !== offer.car.volumeUnit)
      return t('import.cars.unitsDiffer', {
        car: offer.car.name,
        units: unitsOf(offer.car.distanceUnit, offer.car.volumeUnit),
        target: target.name,
        targetUnits: unitsOf(target.distanceUnit, target.volumeUnit),
      })
    if (picked.some((other) => other.car.id !== offer.car.id && !choiceOf(other).asNew && choiceOf(other).target === choice.target)) return t('import.cars.taken', { target: target.name })
    if (nothingChosen(choice.kinds, choice.tyres)) return t('errors.import.nothingChosen', { car: offer.car.name })
    return null
  }
  const ready = picked.length > 0 && picked.every((o) => problemOf(o) === null)
  const usual = defaults.data?.vehicleDefaults

  return (
    <Stack sx={{ gap: 2, alignItems: 'stretch' }}>
      <Typography variant="body2">{t('import.cars.intro', { date: date(data.file.createdAt.slice(0, 10)), version: data.file.version, count: data.cars.length })}</Typography>
      {data.file.trashedCars > 0 && (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('import.cars.trashed', { count: data.file.trashedCars })}
        </Typography>
      )}
      {data.cars.map((offer) => (
        <CarCard
          key={offer.car.id}
          offer={offer}
          targets={data.targets}
          choice={choiceOf(offer)}
          problem={problemOf(offer)}
          showUnits={!usual || usual.distanceUnit !== offer.car.distanceUnit || usual.volumeUnit !== offer.car.volumeUnit}
          token={token}
          // What is chosen per kind is about one target: another target, or a new car, starts from only the missing again.
          onChange={(change) => set(offer, 'asNew' in change || 'target' in change ? { ...change, kinds: defaultKinds(), tyres: defaultTyres(), media: defaultMedia() } : change)}
        />
      ))}
      {picked.length === 0 && (
        <Typography variant="body2" role="status">
          {t('import.cars.none')}
        </Typography>
      )}
      <Stack direction="row" sx={{ gap: 1.5, flexWrap: 'wrap' }}>
        <Button size="large" variant="soft" onClick={onBack}>
          {t('import.cars.back')}
        </Button>
        <Button size="large" disabled={!ready} onClick={onNext}>
          {t('import.cars.next')}
        </Button>
      </Stack>
    </Stack>
  )
}

function CarCard({
  offer,
  targets,
  choice,
  problem,
  showUnits,
  token,
  onChange,
}: {
  offer: Offer
  targets: Offers['targets']
  choice: Choice
  problem: string | null
  showUnits: boolean
  token: string
  onChange: (change: Partial<Choice>) => void
}) {
  const { t } = useImportTranslation()
  const unitsOf = useUnits()
  const heading = useId()
  const target = choice.asNew ? null : (targets.find((v) => v.id === choice.target) ?? null)
  // The kinds' choices need the comparison with a target that can take the car (same units; the server refuses another).
  const comparable = choice.asNew || (target !== null && target.distanceUnit === offer.car.distanceUnit && target.volumeUnit === offer.car.volumeUnit)
  const group = useId()
  const note = useId()
  const { car } = offer
  return (
    <Card component="section" aria-labelledby={heading} sx={{ p: 2 }}>
      <Stack sx={{ gap: 1 }}>
        <FormControlLabel
          control={<Checkbox checked={choice.picked} onChange={(e) => onChange({ picked: e.target.checked })} />}
          label={
            <Typography id={heading} component="h2" variant="h6">
              {car.name}
              {car.licensePlate ? ` · ${car.licensePlate}` : ''}
            </Typography>
          }
        />
        <Typography variant="body2">{t('import.cars.counts', { fuel: car.refuelings, expenses: car.expenses, recurring: car.schedules })}</Typography>
        {!offer.ownedByMe && car.ownerName && (
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('import.cars.owner', { name: car.ownerName })}
          </Typography>
        )}
        {showUnits && (
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('import.cars.units', { units: unitsOf(car.distanceUnit, car.volumeUnit) })}
          </Typography>
        )}
        {choice.picked && (
          <>
            <FormControlLabel control={<Checkbox checked={choice.asNew} onChange={(e) => onChange({ asNew: e.target.checked })} />} label={t('import.cars.asNew')} />
            {!choice.asNew &&
              (targets.length === 0 ? (
                <Typography variant="body2">{t('import.cars.noOwnCars')}</Typography>
              ) : (
                <>
                  <Typography id={group} variant="body2">
                    {t('import.cars.target')}
                  </Typography>
                  <RadioGroup aria-labelledby={group} aria-describedby={problem ? note : undefined} value={choice.target ?? ''} onChange={(e) => onChange({ target: e.target.value })}>
                    {targets.map((target) => (
                      <FormControlLabel
                        key={target.id}
                        value={target.id}
                        control={<Radio />}
                        label={`${target.name}${target.licensePlate ? ` · ${target.licensePlate}` : ''}${target.id === offer.suggestedTargetId ? ` · ${t('import.cars.suggested')}` : ''}`}
                      />
                    ))}
                  </RadioGroup>
                </>
              ))}
            {comparable && <KindsDisclosure token={token} car={car} target={target} kinds={choice.kinds} onKinds={(kinds) => onChange({ kinds })} tyres={choice.tyres} onTyres={(tyres) => onChange({ tyres })} media={choice.media} onMedia={(media) => onChange({ media })} />}
            {problem && (
              <Typography id={note} variant="body2" role="status" sx={{ color: 'error.main' }}>
                {problem}
              </Typography>
            )}
          </>
        )}
      </Stack>
    </Card>
  )
}

// ---- 3. the review -------------------------------------------------------------------------------------------

function ReviewStep({
  token,
  choices,
  onChoices,
  onBack,
  onStarted,
}: {
  token: string
  choices: Record<string, Choice>
  onChoices: (next: Record<string, Choice>) => void
  onBack: () => void
  onStarted: (run: ImportRunFieldsFragment) => void
}) {
  const { t } = useImportTranslation()
  // What is compared is the cars, their targets and their kinds' choices: a policy changed here asks nothing again.
  const asked = JSON.stringify(toInput(choices).map(({ policy: _policy, confirmedName: _name, ...car }) => car))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const compared = useMemo(() => JSON.parse(asked) as ReturnType<typeof toInput>, [asked])
  const [confirming, setConfirming] = useState(false)
  const review = useQuery(BackupImportReviewDocument, { variables: { token, cars: compared }, fetchPolicy: 'network-only' })
  const [start, started] = useMutation(StartBackupImportDocument)

  if (review.error) {
    return (
      <Stack sx={{ gap: 1.5, alignItems: 'flex-start' }}>
        <ErrorMessage error={review.error} />
        <Button size="large" variant="soft" onClick={onBack}>
          {t('import.plan.back')}
        </Button>
      </Stack>
    )
  }
  if (!review.data) return <Loading />

  // The cars whose import deletes: each asks for its target's name, typed, before anything starts (the owner's decisions 6 and 10).
  const replacements: Replacement[] = review.data.backupImportReview
    .filter((car) => car.targetName && replaces(choices[car.carId]?.kinds ?? defaultKinds()))
    .map((car) => {
      const replaced = car.kinds.filter((k) => k.mode === 'REPLACE_ALL')
      return {
        carId: car.carId,
        target: car.targetName ?? '',
        deleted: replaced.map((k) => ({ kind: k.kind as Kind, count: k.targetLive + k.targetTrashed })),
        trashed: replaced.reduce((sum, k) => sum + k.targetTrashed, 0),
        linksLost: car.linksLost,
        photosLost: replaced.reduce((sum, k) => sum + k.photosLost, 0),
      }
    })
  const begin = (names: Record<string, string>) => {
    void start({ variables: { input: { token, cars: toInput(choices, names) } } })
      .then(({ data }) => data && onStarted(data.startBackupImport))
      .catch(() => undefined) // said under the cards
  }

  return (
    <Stack sx={{ gap: 2, alignItems: 'stretch' }}>
      {review.data.backupImportReview.map((car) => (
        <ReviewCard key={car.carId} car={car} kinds={choices[car.carId]?.kinds ?? defaultKinds()} tyres={choices[car.carId]?.tyres ?? defaultTyres()} media={choices[car.carId]?.media ?? defaultMedia()} policy={choices[car.carId]?.policy ?? 'IMPORT_THE_REST'} onPolicy={(policy) => onChoices({ ...choices, [car.carId]: { ...choices[car.carId], policy } })} />
      ))}
      <Typography variant="body2">{t('import.plan.yours')}</Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t('import.plan.mayWait')}
      </Typography>
      {started.error && <ErrorMessage error={started.error} />}
      <Stack direction="row" sx={{ gap: 1.5, flexWrap: 'wrap' }}>
        <Button size="large" variant="soft" disabled={started.loading} onClick={onBack}>
          {t('import.plan.back')}
        </Button>
        <Button
          size="large"
          loading={started.loading}
          onClick={() => (replacements.length > 0 ? setConfirming(true) : begin({}))}
        >
          {t('import.plan.import')}
        </Button>
      </Stack>
      {confirming && (
        <ReplaceConfirmations
          cars={replacements}
          onCancel={() => setConfirming(false)}
          onConfirmed={(names) => {
            setConfirming(false)
            begin(names)
          }}
        />
      )}
    </Stack>
  )
}

export function ReviewCard({ car, kinds, tyres, media, policy, onPolicy }: { car: CarReview; kinds: Kinds; tyres: TyreChoice; media: MediaChoice; policy: RefusedEntryPolicy; onPolicy: (policy: RefusedEntryPolicy) => void }) {
  const { t } = useImportTranslation()
  const tyreLines = useTyreReviewLines()
  const mediaLines = useMediaReviewLines()
  const line = useKindLine()
  const heading = useId()
  const restore = useRestoreMode()
  const restoreLines = useRestoreReviewLines()
  const existing = car.existingRefuelings + car.existingExpenses + car.existingSchedules
  // Only the missing of every kind is said as #337 said it; once a kind has a choice of its own, each kind says what its choice does.
  const perKind = car.kinds.some((k) => k.mode !== 'ONLY_MISSING')
  const replacing = car.targetName != null && car.kinds.some((k) => k.mode === 'REPLACE_ALL')
  return (
    <Card component="section" aria-labelledby={heading} sx={{ p: 2 }}>
      <Stack sx={{ gap: 1 }}>
        <Typography id={heading} component="h2" variant="h6">
          {restore ? car.name : car.targetName ? t('import.plan.cardAdded', { car: car.name, target: car.targetName }) : t('import.plan.cardNew', { car: car.name })}
        </Typography>
        {!restore && !car.ownedByMe && car.ownerName && (
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('import.plan.owner', { name: car.ownerName })}
          </Typography>
        )}
        <Stack component="ul" sx={{ gap: 0.5, m: 0, pl: 2.5 }}>
          {restore && !perKind ? (
            restoreLines(car).map((text) => (
              <Typography key={text} component="li" variant="body2">
                {text}
              </Typography>
            ))
          ) : perKind ? (
            car.kinds.map((k) => {
              const kind = k.kind as Kind
              return (
                <Typography key={kind} component="li" variant="body2" sx={k.mode === 'REPLACE_ALL' ? { color: 'error.main' } : undefined}>
                  {k.mode === 'DONT_IMPORT'
                    ? t(`import.kinds.${kind}.reviewNone`)
                    : k.mode === 'REPLACE_ALL'
                      ? k.targetTrashed > 0
                        ? t(`import.kinds.${kind}.reviewReplace`, { count: k.targetLive, trash: k.targetTrashed, total: k.backup })
                        : line(kind, kinds[kind], k, car.targetName ?? car.name)
                      : k.mode === 'CHOOSE'
                        ? t(`import.kinds.${kind}.reviewChosen`, { count: k.adds, taken: k.takes })
                        : t(`import.kinds.${kind}.reviewMissing`, { new: k.new, differ: k.differ, same: k.same })}
                </Typography>
              )
            })
          ) : (
            <>
              <Typography component="li" variant="body2">
                {t('import.plan.new', { fuel: car.newRefuelings, expenses: car.newExpenses, recurring: car.newSchedules })}
              </Typography>
              {existing > 0 && (
                <Typography component="li" variant="body2">
                  {t('import.plan.existing', { fuel: car.existingRefuelings, expenses: car.existingExpenses, recurring: car.existingSchedules })}
                </Typography>
              )}
              {car.differing > 0 && (
                <Typography component="li" variant="body2">
                  {t('import.plan.differ', { count: car.differing })}
                </Typography>
              )}
            </>
          )}
          {car.inTrash > 0 && (
            <Typography component="li" variant="body2">
              {t('import.plan.inTrash', { count: car.inTrash, target: car.targetName ?? '' })}
            </Typography>
          )}
          <Typography component="li" variant="body2">
            {car.links ? t('import.kinds.links') : t('import.kinds.noLinks')}
          </Typography>
          {[...tyreLines(car, tyres), ...mediaLines(car, media)].map((line) => (
            <Typography key={line} component="li" variant="body2">
              {line}
            </Typography>
          ))}
          {car.targetName && !restore && (
            <Typography component="li" variant="body2">
              {t('import.plan.pastFigures', { target: car.targetName })}
            </Typography>
          )}
          {restore && perKind && restoreLines(car, true).map((text) => (
            <Typography key={text} component="li" variant="body2">
              {text}
            </Typography>
          ))}
        </Stack>
        {replacing ? (
          <Typography variant="body2">{t('import.kinds.allOrNothing', { car: car.targetName ?? car.name })}</Typography>
        ) : (
          <>
            <Typography variant="body2">{t('import.plan.policy')}</Typography>
            <Segmented
              label={`${car.name}: ${t('import.plan.policy')}`}
              value={policy}
              onChange={onPolicy}
              options={[
                { value: 'IMPORT_THE_REST', label: t('import.plan.policyRest') },
                { value: 'LEAVE_CAR_OUT', label: t('import.plan.policyLeaveOut') },
              ]}
            />
          </>
        )}
      </Stack>
    </Card>
  )
}

/**
 * A restore's review of a car (#340): what is missing and comes back under its own ids, or the whole car to its owner; what differs and
 * stays; whose it stays; who gets access back and who had access but has no account. `sharingOnly` for a car whose kinds say the rest.
 */
function useRestoreReviewLines() {
  const { t, i18n } = useImportTranslation()
  return (car: CarReview, sharingOnly = false): string[] => {
    const restore = car.restore
    if (!restore) return []
    const list = (names: string[]) => new Intl.ListFormat(validLocale(i18n.language, i18n.resolvedLanguage), { type: 'conjunction' }).format(names)
    const what = list(
      [
        car.newRefuelings > 0 ? t('import.kinds.refueling.listItem', { count: car.newRefuelings }) : '',
        car.newExpenses > 0 ? t('import.kinds.expense.listItem', { count: car.newExpenses }) : '',
        car.newSchedules > 0 ? t('import.kinds.recurring.listItem', { count: car.newSchedules }) : '',
      ].filter(Boolean),
    )
    const lines: string[] = []
    if (!sharingOnly) {
      if (restore.state === 'HERE') {
        if (what) lines.push(t('restore.review.missing', { list: what }))
        else lines.push(t('restore.cars.nothingMissing'))
        if (car.differing > 0) lines.push(t('import.plan.differ', { count: car.differing }))
      } else if (what) lines.push(restore.ownerName ? t('restore.review.whole', { owner: restore.ownerName, list: what }) : t('restore.review.wholeEveryone', { list: what }))
    }
    if (restore.state === 'HERE') {
      lines.push(restore.ownerName ? t('restore.review.stays', { owner: restore.ownerName }) : t('restore.review.ownerStays'))
      lines.push(t('restore.review.sharingStays'))
    } else {
      if (restore.access.length > 0) lines.push(t('restore.review.access', { names: list(restore.access) }))
      if (restore.goneAccess.length > 0) lines.push(t('restore.review.goneAccess', { names: list(restore.goneAccess) }))
    }
    return lines
  }
}

/** The review's lines about a car's tyres (#339): the new sets that come, those here that stay, those that cannot come and why. */
function useTyreReviewLines() {
  const { t, i18n } = useImportTranslation()
  const keyText = useKeyText()
  return (car: CarReview, tyres: TyreChoice): string[] => {
    const list = (names: string[]) => new Intl.ListFormat(validLocale(i18n.language, i18n.resolvedLanguage), { type: 'conjunction' }).format(names)
    const sets = car.tyres.sets
    const coming = sets.filter((s) => s.state === 'NEW' && !tyres.except.includes(s.id))
    const lines: string[] = []
    if (coming.length > 0)
      lines.push(
        t(car.targetName ? 'import.tyres.newSets' : 'import.tyres.newCarSets', { count: coming.length, names: list(coming.map((s) => s.name)), expenses: car.tyres.expenses }),
      )
    const here = sets.filter((s) => s.state === 'HERE')
    if (here.length > 0) lines.push(t('import.tyres.hereSets', { count: here.length, names: list(here.map((s) => s.name)) }))
    for (const set of sets.filter((s) => s.state === 'IN_TRASH')) lines.push(`${set.name}: ${t('restore.tyres.inTrash')}`)
    for (const set of sets.filter((s) => s.state === 'REFUSED'))
      lines.push(t('import.tyres.refusedSet', { set: set.name, reason: keyText(set.refusalKey ?? '', (set.refusalArgs ?? {}) as Record<string, unknown>) ?? set.refusalKey }))
    if (tyres.noSetLines && car.tyres.noSetLines > 0) lines.push(t('import.tyres.noSetLines', { count: car.tyres.noSetLines, expenses: car.tyres.noSetExpenses }))
    if (coming.length > 0) lines.push(t('import.tyres.reminders'))
    return lines
  }
}

/** The review's lines about a car's media (#339): photos, the picture, charts, the dashboards, by the choice. */
function useMediaReviewLines() {
  const { t } = useImportTranslation()
  return (car: CarReview, choice: MediaChoice): string[] => {
    const m = car.media
    if (!m) return []
    const target = car.targetName ?? ''
    const picture = choice.picture ?? !m.targetPicture
    const dashboard = choice.dashboard ?? !m.targetDashboard
    const lines: string[] = []
    if (m.photosLeftOut) lines.push(t('import.media.noPhotos'))
    else if (choice.photos && m.photosNew + m.photosHere > 0) lines.push(t('import.media.photos', { count: m.photosNew, same: m.photosHere }))
    if (m.picture)
      lines.push(picture ? (m.targetPicture ? t('import.media.pictureReplaces', { target }) : t('import.media.pictureComes')) : m.targetPicture ? t('import.media.pictureKept', { target }) : '')
    if (choice.charts && m.chartsNew + m.chartsHere > 0) {
      lines.push(t('import.media.charts', { count: m.chartsNew - m.ownChartsNew, same: m.chartsHere }))
      if (m.ownChartsNew > 0) lines.push(t('import.media.ownCharts', { count: m.ownChartsNew }))
    }
    if (m.dashboard)
      lines.push(dashboard ? (m.targetDashboard ? t('import.media.dashboardReplaces', { target }) : t('import.media.dashboardComes')) : m.targetDashboard ? t('import.media.dashboardKept', { target }) : '')
    if (m.ownDashboard) lines.push((choice.ownDashboard ?? !m.targetOwnDashboard) ? t('import.media.ownDashboard') : m.targetOwnDashboard ? t('import.media.ownDashboardKept', { target }) : '')
    return lines.filter((line) => line !== '')
  }
}

// ---- the run: waiting, running, done, or nothing imported -------------------------------------------------------

export function RunView({
  run,
  pollMs,
  onChange,
  onBackToReview,
  onAnother,
}: {
  run: ImportRunFieldsFragment
  pollMs: number
  onChange: (run: ImportRunFieldsFragment) => void
  onBackToReview?: () => void
  onAnother: () => void
}) {
  const { t } = useImportTranslation()
  const client = useApolloClient()
  const [cancel, cancelling] = useMutation(CancelImportRunDocument)
  const going = active(run)

  // While it goes or waits the server is asked again; what it answers is the page's state (also after a cancel).
  useEffect(() => {
    if (!going) return
    let stopped = false
    const timer = setInterval(() => {
      void client
        .query({ query: ImportRunDocument, variables: { id: run.id }, fetchPolicy: 'network-only' })
        .then(({ data }) => {
          if (!stopped && data?.importRun) onChange(data.importRun)
        })
        .catch(() => undefined) // out of reach for a moment: the next ask says
    }, pollMs)
    return () => {
      stopped = true
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [going, run.id, pollMs, client])

  if (going) {
    const { progress } = run
    return (
      <Card sx={{ p: 2 }}>
        <Stack sx={{ gap: 1.5, alignItems: 'flex-start' }}>
          <Typography role="status">
            {run.state === 'WAITING'
              ? `${t('import.run.waiting', { count: run.ahead })} ${t('import.run.fileKept')}`
              : t('import.run.running', { car: progress.car, cars: progress.cars, done: progress.done, total: progress.total })}
          </Typography>
          <LinearProgress
            aria-hidden
            sx={{ alignSelf: 'stretch' }}
            variant={run.state === 'WAITING' || progress.total === 0 ? 'indeterminate' : 'determinate'}
            value={progress.total === 0 ? undefined : Math.round((progress.done / progress.total) * 100)}
          />
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('import.run.mayLeave')}
          </Typography>
          {cancelling.error && <ErrorMessage error={cancelling.error} />}
          <ConfirmDialog
            trigger={
              <Button size="large" variant="soft" color="error" disabled={cancelling.loading}>
                {t('import.run.cancel')}
              </Button>
            }
            title={t('import.run.cancelTitle')}
            description={t('import.run.cancelText')}
            confirmLabel={t('import.run.cancel')}
            onConfirm={() => void cancel({ variables: { id: run.id } }).catch(() => undefined)}
          />
        </Stack>
      </Card>
    )
  }
  if (run.state === 'DONE' && run.report) return <Report run={run} onAnother={onAnother} />
  return (
    <Stack sx={{ gap: 1.5, alignItems: 'flex-start' }}>
      <ErrorMessage>
        {run.state === 'DONE' ? t('import.run.gone') : `${t(`import.run.failure.${run.failure ?? 'FAILED'}`, { minutes: run.limitMinutes })} ${t('import.run.nothing')}`}
      </ErrorMessage>
      <Stack direction="row" sx={{ gap: 1.5, flexWrap: 'wrap' }}>
        {onBackToReview && run.state !== 'DONE' && (
          <Button size="large" onClick={onBackToReview}>
            {t('import.run.backToReview')}
          </Button>
        )}
        <Button size="large" variant="soft" onClick={onAnother}>
          {t('import.run.another')}
        </Button>
      </Stack>
    </Stack>
  )
}

/** The kind of a refusal that is the car's own, not an entry's (the server's `ImportRefusedEntry.Car`). */
const CAR_REFUSAL = 'car'

function Report({ run, onAnother }: { run: ImportRunFieldsFragment; onAnother: () => void }) {
  const { t, i18n } = useImportTranslation()
  const restore = useRestoreMode()
  const list = (names: string[]) => new Intl.ListFormat(validLocale(i18n.language, i18n.resolvedLanguage), { type: 'conjunction' }).format(names)
  const { date } = useFormat()
  const keyText = useKeyText()
  const cars = run.report ?? []
  return (
    <Stack sx={{ gap: 2, alignItems: 'stretch' }}>
      <SuccessMessage>
        {cars.some((c) => c.leftOut && c.replacing)
          ? t('import.kinds.finishedOf', { done: cars.filter((c) => !c.leftOut).length, count: cars.length })
          : t('import.run.finished', { count: cars.filter((c) => !c.leftOut).length })}
      </SuccessMessage>
      {cars.map((car) => {
        // A car left out for a refusal of its own (its target went to the trash or changed its units since the review), not for an entry.
        const own = car.leftOut ? car.refused.find((entry) => entry.kind === CAR_REFUSAL) : undefined
        const refused = car.refused.filter((entry) => entry.kind !== CAR_REFUSAL)
        // A car with a Replace all that was put back (#338): left exactly as it was, for an entry that could not be saved or for a
        // photo or tyre log line one of its entries got since the review.
        const putBack = car.leftOut && car.replacing
        const refusedKind = (refused[0]?.kind === 'expense' || refused[0]?.kind === 'recurring' ? refused[0].kind : 'refueling') as Kind
        const perKind = !car.leftOut && car.kinds.some((k) => k.mode !== 'ONLY_MISSING')
        return (
        <Card key={car.carId} component="section" aria-label={car.name} sx={{ p: 2 }}>
          <Stack sx={{ gap: 1, alignItems: 'flex-start' }}>
            <Typography component="h2" variant="h6">
              {putBack
                ? t('import.kinds.leftAsWas', { car: car.targetName ?? car.name })
                : restore
                  ? car.name
                  : car.targetName
                  ? t('import.plan.cardAdded', { car: car.name, target: car.targetName })
                  : t('import.plan.cardNew', { car: car.name })}
            </Typography>
            {putBack && own?.key === 'import.replaceHeldBack' ? (
              <Typography variant="body2">{t('import.kinds.expense.heldSince', { car: car.targetName ?? car.name })}</Typography>
            ) : putBack && !own ? (
              <Typography variant="body2">{t(`import.kinds.${refusedKind}.leftRefused`, { car: car.targetName ?? car.name })}</Typography>
            ) : perKind ? (
              <Stack component="ul" sx={{ gap: 0.5, m: 0, pl: 2.5 }}>
                {car.kinds
                  .filter((k) => k.mode !== 'DONT_IMPORT')
                  .map((k) => (
                    <Typography key={k.kind} component="li" variant="body2">
                      {k.mode === 'REPLACE_ALL'
                        ? t(`import.kinds.${k.kind as Kind}.replaced`, { deleted: k.deleted, imported: k.imported })
                        : t(`import.kinds.${k.kind as Kind}.imported`, { count: k.imported, taken: k.changed })}
                    </Typography>
                  ))}
              </Stack>
            ) : own ? (
              <Typography variant="body2">{t('import.run.leftOutCar', { reason: keyText(own.key, (own.args ?? {}) as Record<string, unknown>) ?? own.key })}</Typography>
            ) : car.leftOut ? (
              <Typography variant="body2">{t('import.run.leftOut')}</Typography>
            ) : (
              <Typography variant="body2">{t('import.run.imported', { fuel: car.refuelings, expenses: car.expenses, recurring: car.schedules })}</Typography>
            )}
            {!car.leftOut && car.existing + car.differing + car.inTrash > 0 && (
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                {t('import.run.skipped', { existing: car.existing, differing: car.differing, inTrash: car.inTrash })}
              </Typography>
            )}
            {refused.length > 0 && (
              <>
                <Typography variant="body2">{t('import.run.refused', { count: refused.length + car.refusedMore })}</Typography>
                <Stack component="ul" sx={{ gap: 0.5, m: 0, pl: 2.5 }}>
                  {refused.map((entry, i) => (
                    <Typography key={i} component="li" variant="body2">
                      {t(`import.run.entry.${(['expense', 'recurring', 'tyreSet', 'tyreLines', 'photo', 'picture', 'chart', 'dashboard'] as const).find((k) => k === entry.kind) ?? 'refueling'}`, { date: entry.date ? date(entry.date) : '', title: entry.title ?? '' })}
                      {': '}
                      {keyText(entry.key, (entry.args ?? {}) as Record<string, unknown>) ?? entry.key}
                    </Typography>
                  ))}
                </Stack>
                {car.refusedMore > 0 && <Typography variant="body2">{t('import.run.refusedMore', { count: car.refusedMore })}</Typography>}
              </>
            )}
            {!car.leftOut && car.tyres && (
              <>
                {car.tyres.sets.length > 0 && (
                  <Typography variant="body2">
                    {t('import.tyres.imported', { count: car.tyres.sets.length, names: car.tyres.sets.join(', '), lines: car.tyres.lines, tyres: car.tyres.tyres })}
                  </Typography>
                )}
                {car.tyres.noSetLines > 0 && <Typography variant="body2">{t('import.tyres.importedNoSet', { count: car.tyres.noSetLines })}</Typography>}
                {car.tyres.amountsHere > 0 && (
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {t('import.tyres.amountsHere', { count: car.tyres.amountsHere })}
                  </Typography>
                )}
              </>
            )}
            {!car.leftOut && car.media && (
              <>
                {car.media.photos > 0 && <Typography variant="body2">{t('import.media.importedPhotos', { count: car.media.photos })}</Typography>}
                {car.media.photosHere > 0 && (
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {t('import.media.photosHere', { count: car.media.photosHere })}
                  </Typography>
                )}
                {car.media.picture && <Typography variant="body2">{t('import.media.importedPicture')}</Typography>}
                {car.media.charts > 0 && <Typography variant="body2">{t('import.media.importedCharts', { count: car.media.charts })}</Typography>}
                {car.media.dashboard && <Typography variant="body2">{t('import.media.importedDashboard')}</Typography>}
                {car.media.ownDashboard && <Typography variant="body2">{t('import.media.importedOwnDashboard')}</Typography>}
                {car.media.tilesLeftOut > 0 && <Typography variant="body2">{t('import.media.tilesLeftOut', { count: car.media.tilesLeftOut })}</Typography>}
              </>
            )}
            {!car.leftOut && car.restore && (
              <>
                {car.restore.cameBack && (
                  <Typography variant="body2">{car.restore.ownerName ? t('restore.report.again', { owner: car.restore.ownerName }) : t('restore.report.againEveryone')}</Typography>
                )}
                {car.restore.grants > 0 && <Typography variant="body2">{t('restore.report.access', { count: car.restore.grants })}</Typography>}
                {car.restore.goneGrantees.length > 0 && (
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {t('restore.report.goneAccess', { names: list(car.restore.goneGrantees) })}
                  </Typography>
                )}
                {car.restore.peopleLeftOut > 0 && (
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {t('restore.report.peopleLeftOut', { count: car.restore.peopleLeftOut })}
                  </Typography>
                )}
              </>
            )}
            {car.vehicleId && !car.leftOut && (
              <Button component={Link} to={`/vehicles/${car.vehicleId}`} size="large" variant="soft" aria-label={`${t('import.run.open')}: ${car.targetName ?? car.name}`}>
                {t('import.run.open')}
              </Button>
            )}
          </Stack>
        </Card>
        )
      })}
      <Stack direction="row" sx={{ gap: 1.5, flexWrap: 'wrap' }}>
        <Button size="large" variant="soft" onClick={onAnother}>
          {t('import.run.another')}
        </Button>
      </Stack>
    </Stack>
  )
}
