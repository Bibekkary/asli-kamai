import {
  boundsFromDuration,
  currentRate,
  localDateKey,
  pad2,
  rateForShift,
  resolveShiftBounds,
  shiftDurationHours,
  vehicleOf,
} from './calc.ts'
import { timeFromIso } from './format.ts'
import type { AppData, EstimateRate, Settings, Shift, Vehicle } from './types.ts'

export type PrefillKey = 'platforms' | 'hours' | 'fuel' | 'km'

export interface Draft {
  id: string | null
  date: string
  /** Known clock start. Empty when only a duration was given. */
  start: string
  end: string
  hours: number
  platforms: string[]
  payout: string
  tips: string
  km: string
  fuelMode: 'actual' | 'estimate'
  fuelAmount: string
  vehicle: Vehicle
  deduction: string
  deductionReason: string
  /** null until the rider answers. */
  deductionInPayout: boolean | null
  note: string
  lockedRate: EstimateRate | null
  lockedVehicle: Vehicle
  prefilled: PrefillKey[]
  /** False while the running cost is still the one copied from the last shift. */
  fuelConfirmed: boolean
}

export function num(value: string): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function str(n: number | null | undefined): string {
  return n != null && n > 0 ? String(n) : ''
}

export function blankDraft(date: string, vehicle: Vehicle = 'petrol'): Draft {
  return {
    id: null,
    date,
    start: '',
    end: '',
    hours: 0,
    platforms: [],
    payout: '',
    tips: '',
    km: '',
    fuelMode: 'actual',
    fuelAmount: '',
    vehicle,
    deduction: '',
    deductionReason: '',
    deductionInPayout: null,
    note: '',
    lockedRate: null,
    lockedVehicle: vehicle,
    prefilled: [],
    fuelConfirmed: true,
  }
}

function lastShift(shifts: Shift[]): Shift | undefined {
  return [...shifts].sort(
    (a, b) => b.startedAt.localeCompare(a.startedAt) || b.createdAt.localeCompare(a.createdAt),
  )[0]
}

export function setHours(draft: Draft, hours: number): void {
  draft.hours = Math.min(24, Math.max(0, Math.round(hours * 60) / 60))
  if (draft.start) draft.end = timeFromIso(boundsFromDuration(draft.date, draft.hours, { start: draft.start }).endedAt)
}

export function setClock(draft: Draft, start: string, end: string): void {
  draft.start = start
  draft.end = end
  if (start && end) {
    const b = resolveShiftBounds(draft.date, start, end)
    draft.hours = shiftDurationHours(b.startedAt, b.endedAt)
  } else if (start && draft.hours > 0) {
    setHours(draft, draft.hours)
  } else if (end && draft.hours > 0) {
    const [h = 0, m = 0] = end.split(':').map(Number)
    const from = Math.max(0, h * 60 + m - Math.round(draft.hours * 60))
    draft.start = `${pad2(Math.floor(from / 60))}:${pad2(from % 60)}`
    draft.hours = (h * 60 + m - from) / 60
  }
}

/** Copies the routine parts of the last shift. Payout, tips, deductions and notes always start empty. */
export function newDraft(data: AppData, today: string, timer?: { startedAt: string; now: Date }, now = new Date()): Draft {
  const vehicle = data.settings.vehicle
  const draft = blankDraft(today, vehicle)
  const last = lastShift(data.shifts)
  const mode = last?.fuelMode ?? data.settings.lastFuelMode
  draft.fuelMode = mode === 'estimate' && currentRate(vehicle, data.settings) ? 'estimate' : 'actual'

  const platforms = (last?.platforms ?? data.settings.lastPlatforms).filter((p) => data.settings.platforms.includes(p))
  if (platforms.length > 0) {
    draft.platforms = [...platforms]
    draft.prefilled.push('platforms')
  }

  if (timer) {
    draft.date = localDateKey(timer.startedAt)
    draft.start = timeFromIso(timer.startedAt)
    setHours(draft, Math.max(1 / 60, shiftDurationHours(timer.startedAt, timer.now.toISOString())))
  } else if (last) {
    const hours = shiftDurationHours(last.startedAt, last.endedAt)
    if (hours > 0) {
      // Reuse the usual start time only for the first shift of a new day, and only once that time has passed.
      const start = timeFromIso(last.startedAt)
      if (!last.timeApprox && localDateKey(last.startedAt) < today && start <= timeFromIso(now.toISOString())) draft.start = start
      setHours(draft, hours)
      draft.prefilled.push('hours')
    }
  }

  if (last && vehicleOf(last) === vehicle) {
    if (draft.fuelMode === 'actual' && last.fuelMode === 'actual' && (last.fuelAmount ?? 0) > 0) {
      draft.fuelAmount = str(last.fuelAmount)
      draft.prefilled.push('fuel')
      draft.fuelConfirmed = false
    } else if (draft.fuelMode === 'estimate' && last.km > 0) {
      draft.km = str(last.km)
      draft.prefilled.push('km')
      draft.fuelConfirmed = false
    }
  }
  return draft
}

export function editDraft(shift: Shift, settings: Settings): Draft {
  const vehicle = vehicleOf(shift)
  const deduction = shift.deduction ?? 0
  return {
    ...blankDraft(localDateKey(shift.startedAt), vehicle),
    id: shift.id,
    start: shift.timeApprox ? '' : timeFromIso(shift.startedAt),
    end: shift.timeApprox ? '' : timeFromIso(shift.endedAt),
    hours: shiftDurationHours(shift.startedAt, shift.endedAt),
    platforms: [...shift.platforms],
    payout: str(shift.payout),
    tips: str(shift.tips),
    km: str(shift.km),
    fuelMode: shift.fuelMode === 'estimate' ? 'estimate' : 'actual',
    fuelAmount: shift.fuelMode === 'actual' ? str(shift.fuelAmount) : '',
    deduction: str(deduction),
    deductionReason: shift.deductionReason ?? '',
    deductionInPayout: deduction > 0 ? Boolean(shift.deductionInPayout) : null,
    note: shift.note ?? '',
    lockedRate: shift.fuelMode === 'estimate' ? rateForShift(shift, settings) : null,
  }
}

export function draftLockedRate(draft: Draft): EstimateRate | null {
  return draft.lockedRate && draft.lockedVehicle === draft.vehicle ? draft.lockedRate : null
}

export function draftRate(draft: Draft, settings: Settings): EstimateRate | null {
  return draftLockedRate(draft) ?? currentRate(draft.vehicle, settings)
}

export type DraftError = 'needPlatform' | 'needPayout' | 'needHours' | 'needDeductionAnswer' | 'needRate' | 'needFuelConfirm'

export function validateDraft(draft: Draft, settings: Settings): DraftError | null {
  if (draft.platforms.length === 0) return 'needPlatform'
  if (num(draft.payout) <= 0 && num(draft.tips) <= 0 && !draft.id) return 'needPayout'
  if (draft.hours <= 0 && !draft.id) return 'needHours'
  if (draft.fuelMode === 'estimate' && num(draft.km) > 0 && !draftRate(draft, settings)) return 'needRate'
  if (!draft.fuelConfirmed) return 'needFuelConfirm'
  if (num(draft.deduction) > 0 && draft.deductionInPayout == null) return 'needDeductionAnswer'
  return null
}

export function draftToShift(draft: Draft, settings: Settings, now: Date, prev?: Shift): Shift {
  const exact = draft.start !== ''
  let bounds: { startedAt: string; endedAt: string }
  if (exact) {
    bounds = boundsFromDuration(draft.date, draft.hours, { start: draft.start })
  } else if (
    prev?.timeApprox &&
    localDateKey(prev.startedAt) === draft.date &&
    Math.abs(shiftDurationHours(prev.startedAt, prev.endedAt) - draft.hours) < 0.01
  ) {
    bounds = { startedAt: prev.startedAt, endedAt: prev.endedAt }
  } else {
    bounds = boundsFromDuration(draft.date, draft.hours, { endNow: localDateKey(now) === draft.date ? now : null })
  }

  const km = num(draft.km)
  const fuel = num(draft.fuelAmount)
  const estimate = draft.fuelMode === 'estimate' && km > 0
  const deduction = num(draft.deduction)
  const stamp = now.toISOString()
  const shift: Shift = {
    id: draft.id ?? crypto.randomUUID(),
    ...bounds,
    platforms: [...draft.platforms],
    payout: num(draft.payout),
    tips: num(draft.tips),
    km,
    fuelMode: estimate ? 'estimate' : fuel > 0 ? 'actual' : 'none',
    fuelAmount: !estimate && fuel > 0 ? fuel : null,
    vehicle: draft.vehicle,
    estimateRate: estimate ? draftRate(draft, settings) : null,
    createdAt: prev?.createdAt ?? stamp,
    updatedAt: stamp,
  }
  if (!exact) shift.timeApprox = true
  if (deduction > 0) {
    shift.deduction = deduction
    shift.deductionReason = draft.deductionReason.trim()
    shift.deductionInPayout = draft.deductionInPayout === true
  }
  if (draft.note.trim()) shift.note = draft.note.trim()
  return shift
}

/** Live preview. An unanswered deduction is left out until the rider says what it is. */
export function previewShift(draft: Draft, settings: Settings, now: Date): Shift {
  const shift = draftToShift({ ...draft, id: draft.id ?? 'preview' }, settings, now)
  if (draft.deductionInPayout == null) delete shift.deduction
  return shift
}
