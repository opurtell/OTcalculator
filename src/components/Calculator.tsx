import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  DEFAULT_CHOICES,
  isKnownBand,
  resolveSettings,
  todayIso,
} from '../app/settings'
import type { CalculatorChoices, Pathway } from '../app/settings'
import { amountInputFor, parseAmount, percentInputFor } from '../app/inputs'
import {
  draftFrom,
  duplicateDraft,
  emptyDraft,
  removeShifts,
  toShift,
  upsertShift,
} from '../app/shifts'
import type { ShiftDraft } from '../app/shifts'
import { formatShortDate } from '../app/dates'
import { formatPayFortnight, payFortnightFor } from '../app/pay-period'
import type { PayFortnight } from '../app/pay-period'
import { fortnightWarnings } from '../app/warnings'
import { payBandFor } from '../data'
import type { Classification } from '../data'
import { calculateFortnight, comparePay } from '../engine/fortnight'
import { otHourlyRate, quickOvertime } from '../engine/overtime'
import { quickCasual } from '../engine/casual'
import type { EmploymentType, IsoDate, OtShift } from '../engine/types'
import type { ReadStatus } from '../storage/preferences'
import { formatMoney } from '../ui/index'
import { CalculatorShell } from './CalculatorShell'
import {
  DeductionsTaxPanel,
  EMPTY_ADVANCED_INPUTS,
  deductionChoiceFrom,
  deductionSettingsFrom,
  superNoteFor,
} from './DeductionsTaxPanel'
import type { AdvancedDeductionInputs } from './DeductionsTaxPanel'
import { FortnightPathway } from './FortnightPathway'
import { FortnightResultPanel } from './FortnightResultPanel'
import { LastFortnightBanner } from './LastFortnightBanner'
import { PayBandFields, clampStep } from './PayBandFields'
import { QuickHoursField, QuickResult } from './QuickPathway'
import { SetupScreen } from './SetupScreen'
import { ShiftSheet } from './ShiftSheet'

export interface CalculatorProps {
  /** Where to start. The persisted record, or the defaults on a fresh device. */
  initialChoices?: CalculatorChoices
  /** True when nothing usable was stored — the user has yet to set a band. */
  startAtSetup?: boolean
  /** False when this browser refuses `localStorage`. Changes the setup copy. */
  canRemember?: boolean
  /**
   * Fired whenever a choice changes, and once when setup completes. Not fired
   * while the setup screen is up: a half-finished band is not worth persisting,
   * and a stored record is what tells the next visit that setup is done.
   */
  onChoicesChange?: (choices: CalculatorChoices) => void
  onClearSettings?: () => void
  /**
   * This pay fortnight's shifts, restored from the device. Empty on a fresh
   * visit, and empty after a fortnight has rolled over — see `shiftsExpired`.
   */
  initialShifts?: readonly OtShift[]
  /**
   * True when the device was holding shifts from an *earlier* pay fortnight,
   * which the read let go of. The user is looking at an empty list they did
   * not empty, so the app says why.
   */
  shiftsExpired?: boolean
  /**
   * The fortnight that just ended, if the device is still holding it — the
   * shifts, the settings they were worked out under, and the period they
   * belong to. Rendered as a banner above everything until the new fortnight
   * has a shift in it, or the user dismisses it.
   *
   * The choices arrive as the fortnight's own, not today's. A pay band edited
   * since would otherwise silently restate a figure the user was never shown.
   */
  lastFortnight?: {
    fortnight: PayFortnight
    shifts: readonly OtShift[]
    choices: CalculatorChoices
  } | null
  /** Fired when the carried fortnight should leave the device for good. */
  onDismissLastFortnight?: () => void
  /** Fired whenever the shift list changes, including on the first render. */
  onShiftsChange?: (shifts: readonly OtShift[]) => void
  /** The pay date, which selects the financial year (§3.8). Injected in tests. */
  payDate?: IsoDate
  /**
   * How the stored settings read on boot. `'repaired'` and `'unreadable'` are
   * the two the user is owed a word about — see `readNotice`.
   */
  readStatus?: ReadStatus
  /**
   * Makes the id for a newly added shift. Absent in the standalone app, which
   * keeps its per-tab `shift-N` counter; a host that syncs shifts across
   * devices passes a UUID generator, because `shift-N` would collide.
   */
  createShiftId?: () => string
  /**
   * Running inside another app that owns persistence (the ACTAS Pay Tracker).
   * Hides what only makes sense for this device's storage: clear-settings,
   * the carried-over last fortnight, the "saved on this device" and "last
   * fortnight was cleared" notes, and the setup screen's device-storage and
   * privacy wording, which would be untrue for a host that syncs.
   *
   * Employment comes from the host: there is no Employment toggle anywhere,
   * and `initialChoices.employment` (full-time or casual) is priced and
   * reported back as passed. The host changes it from its own profile.
   */
  embedded?: boolean
  /** Host copy shown above the shift list. Rendered only when `embedded`. */
  embeddedNote?: ReactNode
}

/**
 * The app's spine: it owns what the user has chosen and nothing else.
 *
 * Persistence is not its business — it reports changes upward and takes its
 * starting point as a prop, so `src/storage/` and this file can be read,
 * tested and changed independently.
 *
 * Every editable number is held here as the *string the user typed*, parsed on
 * its way to the engine. See `app/inputs.ts` for why.
 */
export function Calculator({
  initialChoices = DEFAULT_CHOICES,
  startAtSetup = true,
  canRemember = true,
  onChoicesChange,
  onClearSettings,
  initialShifts = [],
  shiftsExpired = false,
  lastFortnight = null,
  onDismissLastFortnight,
  onShiftsChange,
  payDate,
  readStatus,
  createShiftId,
  embedded = false,
  embeddedNote,
}: CalculatorProps) {
  // Embedded, the host decides employment from its own profile and the
  // toggle stays hidden; the user changes it there, not here.
  const [fields, setFields] = useState(() => fieldsFrom(initialChoices))
  const [inSetup, setInSetup] = useState(startAtSetup)
  // Not part of the persisted choices, and deliberately not per-pathway state
  // either: a number typed on the quick tab survives a look at the fortnight
  // tab and back, which is the round trip someone weighing a shift actually
  // makes. It does not survive a reload, and should not — §4.4.
  const [quickHoursInput, setQuickHoursInput] = useState('')

  // Shifts are kept on the device for the pay fortnight they belong to, and no
  // longer (§4.4). The stale-data trap that argued against saving them at all
  // is specifically last fortnight's pickups inflating this one, and the
  // expiry in `storage/shifts.ts` is what closes it.
  const [shifts, setShifts] = useState<OtShift[]>(() => [...initialShifts])
  // Whether the list has been touched this session. It gates one line of copy:
  // "last fortnight's shifts were cleared" is a fact about the boot read, and
  // left alone it would reappear the moment a user cleared the list themselves
  // — where it reads as an explanation of the tap they just made.
  const [listTouched, setListTouched] = useState(false)
  // The sheet is open exactly when there is a draft.
  const [draft, setDraft] = useState<ShiftDraft | null>(null)
  // A deletion happens immediately and is taken back from the undo row, rather
  // than being interrupted by a dialog asking whether it was meant (§7).
  const [pendingDelete, setPendingDelete] = useState<OtShift[] | null>(null)
  // What to give focus back to when the sheet closes. `Sheet` takes focus on
  // open and cannot know where it came from — the add button, a row, a row's
  // menu — so the side that opened it remembers (§8).
  const sheetOpenedFrom = useRef<HTMLElement | null>(null)
  // The fortnight that just ended, while it is still worth showing. Held in
  // state rather than read straight from the prop so the banner can leave the
  // moment the user moves on, without waiting for a reload to notice.
  const [carriedOver, setCarriedOver] = useState(lastFortnight)

  const choices = choicesFrom(fields)
  const date = payDate ?? todayIso()
  // Which pay fortnight the app is holding shifts for. Only the copy uses it —
  // the entered dates are the user's business, and a shift dated outside the
  // period is still priced (the §7 span warning is what says so).
  const fortnight = payFortnightFor(date)

  // The sanitising in `fieldsFrom` guarantees a classification and step that
  // name a real Annex A row, so this cannot be null in practice. Keeping the
  // branch rather than asserting means a gutted pay table shows the setup
  // screen instead of a blank page.
  const resolved = resolveSettings(choices, date)

  const notify = useRef(onChoicesChange)
  notify.current = onChoicesChange
  useEffect(() => {
    if (inSetup) return
    notify.current?.(choicesFrom(fields))
  }, [fields, inSetup])

  // Unlike the choices, this fires during setup too. The list is empty there,
  // and an empty list is what tells storage to let go of its record — which is
  // exactly what clearing the settings should do to the shifts as well.
  const notifyShifts = useRef(onShiftsChange)
  notifyShifts.current = onShiftsChange
  useEffect(() => {
    notifyShifts.current?.(shifts)
  }, [shifts])

  // The carried fortnight has done its job the moment this one has a shift in
  // it: the user has looked at it and moved on, and a banner about the old
  // figure sitting above the new one is just something in the way.
  //
  // This effect only lets go of the *record*. Whether the banner is on screen
  // is decided at render time by the same test (`carried`, below), so a load
  // that somehow arrives with both — a device that refused the clearing write —
  // shows no banner rather than flashing one until the effect catches up.
  //
  // Keyed on the list being non-empty rather than on an add, so a list restored
  // from the undo row counts too: the question is whether there is a current
  // fortnight to look at, not how it came to be there.
  const notifyDismiss = useRef(onDismissLastFortnight)
  notifyDismiss.current = onDismissLastFortnight
  useEffect(() => {
    if (shifts.length === 0 || carriedOver === null) return
    setCarriedOver(null)
    notifyDismiss.current?.()
  }, [shifts, carriedOver])

  function update(patch: Partial<Fields>) {
    setFields((current) => ({ ...current, ...patch }))
  }

  /** Opens the sheet, remembering what to hand focus back to. */
  function openDraft(next: ShiftDraft) {
    sheetOpenedFrom.current =
      typeof document === 'undefined' || !(document.activeElement instanceof HTMLElement)
        ? null
        : document.activeElement
    setDraft(next)
  }

  /** Closes the sheet and returns focus. A stale node makes this a no-op. */
  function closeDraft() {
    setDraft(null)
    sheetOpenedFrom.current?.focus()
    sheetOpenedFrom.current = null
  }

  function commitDraft() {
    if (draft === null) return
    const shift = toShift(draft, createShiftId)
    if (shift === null) return

    setShifts((current) => upsertShift(current, shift))
    setListTouched(true)
    closeDraft()
  }

  function openDraftFor(shiftId: string, copy: boolean) {
    const shift = shifts.find((existing) => existing.id === shiftId)
    if (shift === undefined) return
    openDraft(copy ? duplicateDraft(shift) : draftFrom(shift))
  }

  /**
   * "Clear shifts" — one tap, no confirmation.
   *
   * It goes through the same path a single deletion does, which is what makes
   * one tap safe: the undo row appears and the whole list comes back. That is
   * the difference from "Clear saved settings", which asks first because
   * nothing survives it to be restored from.
   */
  function clearAllShifts() {
    deleteShifts(shifts.map((shift) => shift.id))
  }

  /** Delete now, restore from the undo row (§7). */
  function deleteShifts(shiftIds: readonly string[]) {
    const { kept, removed } = removeShifts(shifts, shiftIds)
    if (removed.length === 0) return

    setShifts(kept)
    setListTouched(true)
    setPendingDelete(removed)
    // Editing a shift that is no longer there would commit it back on save.
    if (draft !== null && draft.id !== null && shiftIds.includes(draft.id)) {
      setDraft(null)
    }
  }

  if (resolved === null) {
    return (
      <SetupScreen
        {...bandFieldProps()}
        canRemember={canRemember}
        embedded={embedded}
        onContinue={() => setInSetup(false)}
      />
    )
  }

  const { settings, captions, advancedDeductions } = resolved

  const result = calculateFortnight(shifts, settings)

  // Last fortnight, recomputed from what it was actually worked out on: its own
  // shifts, its own settings, and its own pay date — which is what keeps the
  // financial year and the Annex C meal rate the ones that were in force then
  // (§3.8, C20.2). `resolveSettings` returns null for a band that has since
  // left the pay tables, and a fortnight the app can no longer price is one it
  // has nothing honest to say about, so the banner simply does not appear.
  //
  // It is also only shown while this fortnight is still empty — a banner about
  // last fortnight above a list of this fortnight's shifts is one figure too
  // many on the screen.
  const carriedResolved =
    carriedOver === null || shifts.length > 0
      ? null
      : resolveSettings(carriedOver.choices, carriedOver.fortnight.end)
  const carried =
    carriedOver === null || carriedResolved === null
      ? null
      : {
          fortnight: carriedOver.fortnight,
          shiftCount: carriedOver.shifts.length,
          bandSummary: `${carriedOver.choices.band.classification} Step ${carriedOver.choices.band.step}${
            carriedOver.choices.employment === 'casual' ? ' · Casual' : ''
          }`,
          captions: carriedResolved.captions,
          result: calculateFortnight(carriedOver.shifts, carriedResolved.settings),
        }
  const warnings = fortnightWarnings(
    shifts,
    result.flags,
    settings.holidays,
    fields.employment,
  )

  // The quick pathway, when it has a number to work with. Both pathways reach
  // their net figure through the same `comparePay`, so the same overtime can
  // never be worth two different amounts depending on which tab you are on.
  //
  // A casual has no salary for the hours to sit on top of, so their quick
  // figure is one shift on its own: "without" is nothing, "with" is the shift.
  const isCasual = fields.employment === 'casual'
  const quickHours = parseAmount(quickHoursInput) ?? 0
  const quick =
    quickHours <= 0
      ? null
      : isCasual
        ? quickCasual(quickHours, settings.band.annualBase)
        : quickOvertime(quickHours, settings.band.annualBase)
  const quickComparison =
    quick === null
      ? null
      : comparePay(quick.gross, settings, isCasual ? 0 : undefined)

  function bandFieldProps() {
    const band = payBandFor(fields.classification, fields.step)
    return {
      classification: fields.classification,
      step: fields.step,
      onClassificationChange: (classification: Classification) =>
        update({
          classification,
          step: clampStep(classification, fields.step),
        }),
      onStepChange: (step: number) => update({ step }),
      employment: fields.employment,
      // Leaving the handler out is what hides the toggle (see PayBandFields).
      onEmploymentChange: embedded
        ? undefined
        : (employment: EmploymentType) => update({ employment }),
      baseAnnual: band?.annualBase ?? 0,
      // A casual has no fortnightly salary to show; the figure every one of
      // their shifts is priced from is the base hourly rate.
      fortnightly:
        fields.employment === 'casual'
          ? otHourlyRate(resolved?.settings.band.annualBase ?? band?.annualBase ?? 0, 1)
          : (resolved?.derivedFortnightlyGross ?? 0),
      overridden: fields.overridden,
      onOverride: () =>
        update({
          overridden: true,
          // Seed both fields with what the app was deriving, so the override
          // starts from the figure on screen rather than from an empty box.
          baseAnnualInput: amountInputFor(band?.annualBase ?? null),
          fortnightlyInput: amountInputFor(
            resolved?.derivedFortnightlyGross ?? null,
          ),
        }),
      baseAnnualInput: fields.baseAnnualInput,
      fortnightlyInput: fields.fortnightlyInput,
      onBaseAnnualInputChange: (value: string) =>
        update({ baseAnnualInput: value }),
      onFortnightlyInputChange: (value: string) =>
        update({ fortnightlyInput: value }),
      notice: readNotice(readStatus),
    }
  }

  if (inSetup) {
    return (
      <SetupScreen
        {...bandFieldProps()}
        canRemember={canRemember}
        embedded={embedded}
        onContinue={() => setInSetup(false)}
      />
    )
  }

  const bandLabel = `${fields.classification} Step ${fields.step}${isCasual ? ' · Casual' : ''}`

  return (
    <CalculatorShell
      payFortnightLabel={`Pay fortnight ${formatPayFortnight(fortnight)}`}
      banner={
        embedded || carried === null ? null : (
          <LastFortnightBanner
            fortnight={carried.fortnight}
            result={carried.result}
            bandSummary={carried.bandSummary}
            captions={carried.captions}
            shiftCount={carried.shiftCount}
            onDismiss={() => {
              setCarriedOver(null)
              onDismissLastFortnight?.()
            }}
          />
        )
      }
      pathway={fields.pathway}
      onPathwayChange={(pathway: Pathway) => update({ pathway })}
      result={
        // On the quick tab with hours entered, the result is what those hours
        // add. Everywhere else it is the fortnight itself — an empty hours
        // field has nothing to say, and a zero in the loud position would be
        // an answer to a question nobody asked.
        quick !== null && quickComparison !== null && fields.pathway === 'quick' ? (
          <QuickResult
            comparison={quickComparison}
            overtime={quick}
            employment={fields.employment}
          />
        ) : (
          <FortnightResultPanel
            result={result}
            bandSummary={bandLabel}
            captions={captions}
            settings={settings}
            advancedDeductions={advancedDeductions}
            superNote={superNoteFor(fields.advanced)}
          />
        )
      }
      bandSummary={`${bandLabel} · ${wholeDollars(settings.band.annualBase)}`}
      payBand={<PayBandFields {...bandFieldProps()} />}
      deductionsSummary={deductionsSummary(fields)}
      deductionsTax={
        <DeductionsTaxPanel
          fixedInput={fields.fixedInput}
          percentInput={fields.percentInput}
          onFixedInputChange={(value) => update({ fixedInput: value })}
          onPercentInputChange={(value) => update({ percentInput: value })}
          advanced={fields.advanced}
          onAdvancedChange={(patch) =>
            update({ advanced: { ...fields.advanced, ...patch } })
          }
          claimsTaxFreeThreshold={fields.claimsTaxFreeThreshold}
          hasStudyDebt={fields.hasStudyDebt}
          onClaimsTaxFreeThresholdChange={(claimsTaxFreeThreshold) =>
            update({ claimsTaxFreeThreshold })
          }
          onHasStudyDebtChange={(hasStudyDebt) => update({ hasStudyDebt })}
          gross={result.withOt.gross}
        />
      }
      showClearSettings={!embedded}
      onClearSettings={() => {
        setFields(fieldsFrom(DEFAULT_CHOICES))
        setInSetup(true)
        // The shifts go too, and the control says so. Leaving a fortnight of
        // entered shifts on a device whose owner just asked to be forgotten
        // would make the copy a lie, and the empty list is what tells storage
        // to drop its record.
        setShifts([])
        setPendingDelete(null)
        // Nothing survives this control, and its question names the shifts —
        // which the carried fortnight is a copy of. Leaving it would be the
        // one thing on screen that outlived "clear everything".
        setCarriedOver(null)
        onClearSettings?.()
      }}
    >
      {fields.pathway === 'quick' ? (
        <QuickHoursField
          hoursInput={quickHoursInput}
          onHoursInputChange={setQuickHoursInput}
          employment={fields.employment}
          onUseFortnight={() => update({ pathway: 'fortnight' })}
        />
      ) : (
        <>
          {draft !== null ? (
            <ShiftSheet
              draft={draft}
              onDraftChange={setDraft}
              onCommit={commitDraft}
              onClose={closeDraft}
              band={settings.band}
              holidays={settings.holidays}
              meals={settings.meals}
              employment={fields.employment}
              level2Band={settings.level2Band}
            />
          ) : null}
          <FortnightPathway
            attendances={result.attendances}
            employment={fields.employment}
            mealOccasions={result.mealAllowance.occasions}
            shifts={shifts}
            warnings={warnings}
            storageNote={
              // The host owns persistence, so what this device holds is not
              // the app's to describe.
              embedded
                ? undefined
                : shiftStorageNote({
                    hasShifts: shifts.length > 0,
                    canRemember,
                    expired: shiftsExpired && !listTouched,
                    fortnight,
                  })
            }
            embeddedNote={embedded ? embeddedNote : undefined}
            onAdd={() => openDraft(emptyDraft())}
            onClearAll={clearAllShifts}
            onEdit={(shiftId) => openDraftFor(shiftId, false)}
            onDuplicate={(shiftId) => openDraftFor(shiftId, true)}
            onDelete={deleteShifts}
            pendingDelete={
              pendingDelete === null
                ? null
                : {
                    id: pendingDelete.map((shift) => shift.id).join('+'),
                    message: deletedMessage(pendingDelete),
                  }
            }
            onUndoDelete={() => {
              setShifts((current) =>
                pendingDelete === null ? current : [...current, ...pendingDelete],
              )
              setPendingDelete(null)
            }}
            onExpireDelete={() => setPendingDelete(null)}
          />
        </>
      )}
    </CalculatorShell>
  )
}

// ---------------------------------------------------------------------------
// Field state — the typed strings, and the round trip to persisted choices
// ---------------------------------------------------------------------------

export interface Fields {
  classification: Classification
  step: number
  overridden: boolean
  baseAnnualInput: string
  fortnightlyInput: string
  fixedInput: string
  percentInput: string
  /** The advanced split's fields. Live only while `advanced.enabled`. */
  advanced: AdvancedDeductionInputs
  claimsTaxFreeThreshold: boolean
  hasStudyDebt: boolean
  pathway: Pathway
  employment: EmploymentType
}

/**
 * Choices in, field strings out — sanitising the band on the way.
 *
 * A stored record outlives the table it was written against, so a
 * classification or step that no longer exists falls back to the default
 * rather than propagating into every figure on screen.
 */
export function fieldsFrom(choices: CalculatorChoices): Fields {
  const band = isKnownBand(choices.band) ? choices.band : DEFAULT_CHOICES.band
  const overridden =
    band.annualBase !== null || band.fortnightlyGross !== null

  return {
    classification: band.classification as Classification,
    step: band.step,
    overridden,
    baseAnnualInput: amountInputFor(band.annualBase),
    fortnightlyInput: amountInputFor(band.fortnightlyGross),
    fixedInput: amountInputFor(choices.deductions.fixedPerFortnight),
    percentInput: percentInputFor(choices.deductions.percentOfGross),
    advanced: advancedInputsFrom(choices.deductions.advanced),
    claimsTaxFreeThreshold: choices.tax.claimsTaxFreeThreshold,
    hasStudyDebt: choices.tax.hasStudyDebt,
    pathway: choices.pathway,
    employment: choices.employment,
  }
}

/**
 * The stored advanced split as field strings.
 *
 * `undefined` — a record from before advanced mode, or one belonging to someone
 * who has never opened it — gives empty fields with the toggle off, which is the
 * same thing that record has always meant.
 */
function advancedInputsFrom(
  advanced: CalculatorChoices['deductions']['advanced'],
): AdvancedDeductionInputs {
  if (advanced === undefined) return EMPTY_ADVANCED_INPUTS

  return {
    enabled: advanced.enabled,
    superMode: advanced.superMode,
    superPercentInput: percentInputFor(advanced.superPercentOfGross),
    superAmountInput: amountInputFor(advanced.superPerFortnight),
    livingExpensesInput: amountInputFor(advanced.livingExpenses),
    mealsEntertainmentInput: amountInputFor(advanced.mealsAndEntertainment),
    unionFeesInput: amountInputFor(advanced.unionFees),
  }
}

/** The inverse: what gets persisted, with every string parsed to a figure. */
export function choicesFrom(fields: Fields): CalculatorChoices {
  const deductions = deductionChoiceFrom(
    fields.fixedInput,
    fields.percentInput,
    fields.advanced,
  )

  return {
    band: {
      classification: fields.classification,
      step: fields.step,
      annualBase: fields.overridden ? overrideFrom(fields.baseAnnualInput) : null,
      fortnightlyGross: fields.overridden
        ? overrideFrom(fields.fortnightlyInput)
        : null,
    },
    tax: {
      claimsTaxFreeThreshold: fields.claimsTaxFreeThreshold,
      hasStudyDebt: fields.hasStudyDebt,
    },
    deductions,
    pathway: fields.pathway,
    employment: fields.employment,
  }
}

/**
 * An override field's value, or `null` for "no override".
 *
 * Zero is not an override. Someone who clears the box mid-edit means "I have
 * not said yet", not "I earn nothing", and deriving from the table is the only
 * sensible reading of an empty field.
 */
function overrideFrom(value: string): number | null {
  const parsed = parseAmount(value)
  return parsed === null || parsed <= 0 ? null : parsed
}

/**
 * What to say about a settings read that didn't go cleanly, or nothing.
 *
 * `readPreferences` repairs fields one at a time (§4.4), so a `'repaired'` read
 * means the user is looking at a mix of what they saved and what the app had
 * to default — worth a quiet line, because the figure on screen may not be the
 * one they entered. Silence here would be the app quietly changing someone's
 * pay band. `'unreadable'` already sends them to the setup screen; the note
 * says why they are seeing it again.
 *
 * `'empty'` and `'ok'` say nothing: a first visit is not an incident.
 */
export function readNotice(status: ReadStatus | undefined): string | undefined {
  if (status === 'repaired') {
    return "Some saved settings couldn't be read and were set back to the defaults. Check the figures below are still yours."
  }
  if (status === 'unreadable') {
    return "Your saved settings couldn't be read, so we've started fresh. Setting your pay band again is all it takes."
  }
  return undefined
}

/**
 * What to say about shifts being held on the device, or nothing.
 *
 * Two cases, and both are the same principle as never showing an unexplained
 * figure: a list that survived a reload should say why it did, and a list that
 * emptied itself between one visit and the next should say why it did that.
 *
 * Nothing is said when the browser has no storage — the setup screen has
 * already told that user they will be setting things each visit — and nothing
 * is said on an ordinary empty list, because a first visit is not an event.
 */
export function shiftStorageNote({
  hasShifts,
  canRemember,
  expired,
  fortnight,
}: {
  hasShifts: boolean
  canRemember: boolean
  expired: boolean
  fortnight: PayFortnight
}): string | undefined {
  if (!canRemember) return undefined

  if (hasShifts) {
    return `Saved on this device for the pay fortnight ${formatPayFortnight(
      fortnight,
    )}. They clear themselves when the next one starts.`
  }
  if (expired) {
    return `Shifts from the last pay fortnight were cleared when this one started on ${formatShortDate(
      fortnight.start,
    )}.`
  }
  return undefined
}

/** `Shift deleted` / `2 shifts deleted`, past tense — it already happened. */
function deletedMessage(removed: readonly OtShift[]): string {
  if (removed.length === 1) {
    return `${formatShortDate(removed[0].date)} shift deleted`
  }
  return `${removed.length} shifts deleted`
}

/** `$95,698` — cents on an annual salary are noise in a one-line summary. */
function wholeDollars(amount: number): string {
  return formatMoney(Math.round(amount)).replace('.00', '')
}

/**
 * `Deductions: $611.00 + 5% · Study debt on` (§7).
 *
 * Built from the *active* settings, so advanced mode summarises the four
 * categories it is calculating on rather than the two simple fields still
 * sitting behind it. A collapsed summary that named figures the app was
 * ignoring would be worse than no summary at all.
 */
function deductionsSummary(fields: Fields): string {
  const parts: string[] = []
  const deductions = deductionSettingsFrom(
    fields.fixedInput,
    fields.percentInput,
    fields.advanced,
  )

  if (deductions.fixedPerFortnight > 0) {
    parts.push(formatMoney(deductions.fixedPerFortnight))
  }
  if (deductions.percentOfGross > 0) {
    parts.push(`${percentInputFor(deductions.percentOfGross)}%`)
  }

  const label = fields.advanced.enabled ? 'Deductions (advanced)' : 'Deductions'
  const deductionLine =
    parts.length === 0 ? 'No deductions' : `${label}: ${parts.join(' + ')}`
  const debtLine = fields.hasStudyDebt ? 'Study debt on' : 'Study debt off'
  const thresholdLine = fields.claimsTaxFreeThreshold
    ? null
    : 'No tax-free threshold'

  return [deductionLine, debtLine, thresholdLine].filter(Boolean).join(' · ')
}
