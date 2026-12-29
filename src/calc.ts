import type {
  Cost,
  CostPeriod,
  DaySummary,
  EstimateRate,
  FuelResult,
  GroupRate,
  RangeSummary,
  Settings,
  Shift,
  TimeSlot,
  Vehicle,
} from './types.ts'

export const DEFAULT_PLATFORMS = ['Swiggy', 'Zomato', 'Blinkit', 'Zepto']

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function localDateKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

export function addDays(dateKey: string, days: number): string {
  const d = parseDateKey(dateKey)
  d.setDate(d.getDate() + days)
  return localDateKey(d)
}

export function startOfWeekMonday(dateKey: string): string {
  const d = parseDateKey(dateKey)
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  d.setDate(d.getDate() + diff)
  return localDateKey(d)
}

export function monthKey(dateKey: string): string {
  return dateKey.slice(0, 7)
}

export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate()
}

export function eachDate(from: string, to: string): string[] {
  const out: string[] = []
  let cur = from
  while (cur <= to) {
    out.push(cur)
    cur = addDays(cur, 1)
  }
  return out
}

export function combineLocal(dateKey: string, timeHHMM: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  const [hh, mm] = timeHHMM.split(':').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0, 0, 0)
}

/** If the end clock time is earlier than start, the shift crossed midnight. Equal times stay zero hours. */
export function resolveShiftBounds(
  dateKey: string,
  startHHMM: string,
  endHHMM: string,
): { startedAt: string; endedAt: string } {
  const start = combineLocal(dateKey, startHHMM)
  let end = combineLocal(dateKey, endHHMM)
  if (end.getTime() < start.getTime()) {
    end = new Date(end.getTime() + 24 * 60 * 60 * 1000)
  }
  return { startedAt: start.toISOString(), endedAt: end.toISOString() }
}

export function shiftDurationHours(startedAt: string, endedAt: string): number {
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return 0
  return ms / 3_600_000
}

export function shiftGross(shift: Pick<Shift, 'payout' | 'tips'>): number {
  return roundMoney(shift.payout + shift.tips)
}

export function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export type FuelSettings = Pick<Settings, 'mileageKmPerL' | 'petrolPricePerL'> &
  Partial<Pick<Settings, 'evRangeKm' | 'evChargeCost'>>

type FuelInputs = Pick<Shift, 'fuelMode' | 'fuelAmount' | 'km' | 'vehicle' | 'estimateRate'>

export function vehicleOf(shift: Pick<Shift, 'vehicle'>): Vehicle {
  return shift.vehicle === 'ev' ? 'ev' : 'petrol'
}

function validRate(kmPerUnit: number | null | undefined, pricePerUnit: number | null | undefined): EstimateRate | null {
  if (kmPerUnit == null || pricePerUnit == null) return null
  if (!(kmPerUnit > 0) || !(pricePerUnit > 0)) return null
  return { kmPerUnit, pricePerUnit }
}

export function currentRate(vehicle: Vehicle, settings: FuelSettings): EstimateRate | null {
  return vehicle === 'ev'
    ? validRate(settings.evRangeKm, settings.evChargeCost)
    : validRate(settings.mileageKmPerL, settings.petrolPricePerL)
}

export function rateForShift(shift: Pick<Shift, 'vehicle' | 'estimateRate'>, settings: FuelSettings): EstimateRate | null {
  const locked = shift.estimateRate
  return (locked && validRate(locked.kmPerUnit, locked.pricePerUnit)) || currentRate(vehicleOf(shift), settings)
}

/** Petrol: km / mileage * price per litre. EV: km / range per charge * cost per charge. */
export function fuelForShift(shift: FuelInputs, settings: FuelSettings): FuelResult {
  if (shift.fuelMode === 'actual') {
    const amount = shift.fuelAmount == null ? 0 : Math.max(0, shift.fuelAmount)
    return { amount: roundMoney(amount), estimated: false, missingInputs: shift.fuelAmount == null }
  }

  if (shift.fuelMode === 'estimate') {
    const rate = rateForShift(shift, settings)
    if (shift.km > 0 && rate) {
      return {
        amount: roundMoney((shift.km / rate.kmPerUnit) * rate.pricePerUnit),
        estimated: true,
        missingInputs: false,
      }
    }
    return { amount: 0, estimated: true, missingInputs: true }
  }

  return { amount: 0, estimated: false, missingInputs: false }
}

/** Lock the current rate onto older estimated shifts before that rate changes. */
export function lockEstimateRates(shifts: Shift[], settings: FuelSettings): Shift[] {
  return shifts.map((shift) => {
    if (shift.fuelMode !== 'estimate' || shift.estimateRate) return shift
    const rate = currentRate(vehicleOf(shift), settings)
    return rate ? { ...shift, estimateRate: rate } : shift
  })
}

export interface EnergyRow {
  vehicle: Vehicle
  amount: number
  estimated: boolean
}

/** Ledger rows for petrol and EV charging. Shows the rider's own bike type when nothing was logged. */
export function energyRows(
  summary: Pick<DaySummary, 'petrol' | 'petrolEstimated' | 'petrolShifts' | 'ev' | 'evEstimated' | 'evShifts'>,
  fallback: Vehicle,
): EnergyRow[] {
  const petrol: EnergyRow = { vehicle: 'petrol', amount: summary.petrol, estimated: summary.petrolEstimated }
  const ev: EnergyRow = { vehicle: 'ev', amount: summary.ev, estimated: summary.evEstimated }
  if (summary.petrolShifts > 0 && summary.evShifts > 0) return [petrol, ev]
  if (summary.evShifts > 0) return [ev]
  if (summary.petrolShifts > 0) return [petrol]
  return [fallback === 'ev' ? ev : petrol]
}

export function shiftDeduction(shift: Pick<Shift, 'deduction' | 'deductionInPayout'>): {
  subtracted: number
  alreadyInPayout: number
} {
  const amount = Number.isFinite(shift.deduction) ? roundMoney(Math.max(0, shift.deduction ?? 0)) : 0
  return shift.deductionInPayout
    ? { subtracted: 0, alreadyInPayout: amount }
    : { subtracted: amount, alreadyInPayout: 0 }
}

export function shiftDirectNet(
  shift: FuelInputs & Pick<Shift, 'payout' | 'tips' | 'deduction' | 'deductionInPayout'>,
  settings: FuelSettings,
): number {
  return roundMoney(shiftGross(shift) - fuelForShift(shift, settings).amount - shiftDeduction(shift).subtracted)
}

export function hourlyRate(net: number, hours: number): number | null {
  if (!(hours > 0) || !Number.isFinite(hours) || !Number.isFinite(net)) return null
  return roundMoney(net / hours)
}

/**
 * Monthly costs saved before start months existed already counted in every month.
 * Keeping that start leaves figures people have already seen unchanged.
 */
export const LEGACY_COST_MONTH = '0001-01'

export function validMonthKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

export function costPeriods(cost: Cost): CostPeriod[] {
  if (cost.periods?.length) return cost.periods
  return [{ from: LEGACY_COST_MONTH, amount: Math.max(0, cost.amount) }]
}

/** Amount of one monthly cost in `month`. Zero before it starts and from the month it stops. */
export function recurringAmountInMonth(cost: Cost, month: string): number {
  if (!cost.recurring) return 0
  if (cost.until && month >= cost.until) return 0
  let amount = 0
  for (const period of costPeriods(cost)) {
    if (period.from <= month) amount = Math.max(0, period.amount)
  }
  return roundMoney(amount)
}

export function monthlyCostActive(cost: Cost, month: string): boolean {
  return cost.recurring && (!cost.until || cost.until > month)
}

export function withMonthlyStart(cost: Cost, month: string): Cost {
  const amount = Math.max(0, cost.amount)
  return { ...cost, amount, recurring: true, periods: [{ from: month, amount }], until: undefined }
}

/** A new amount starts this month. A second change in the same month replaces that month's amount. */
export function changeMonthlyCost(cost: Cost, month: string, amount: number): Cost {
  const next = Math.max(0, amount)
  const periods = costPeriods(cost).map((period) => ({ ...period }))
  const last = periods[periods.length - 1]
  if (last && last.from === month) last.amount = next
  else periods.push({ from: month, amount: next })
  return { ...cost, amount: next, periods, until: undefined }
}

/** Stops the cost from `month` onward. Earlier months keep their amounts. */
export function stopMonthlyCost(cost: Cost, month: string): Cost {
  return { ...cost, periods: costPeriods(cost).map((period) => ({ ...period })), until: month }
}

/** A typing mistake: every month this cost already covered uses the corrected amount. */
export function correctMonthlyCost(cost: Cost, amount: number): Cost {
  const next = Math.max(0, amount)
  return {
    ...cost,
    amount: next,
    periods: costPeriods(cost).map((period) => ({ ...period, amount: next })),
  }
}

export function monthlyRecurringTotal(costs: Cost[], month: string): number {
  return roundMoney(costs.reduce((sum, cost) => sum + recurringAmountInMonth(cost, month), 0))
}

/**
 * Each monthly cost is spread evenly over every calendar day of the month, rest days included.
 * Shares are whole paise, and the first days of the month carry the leftover paise,
 * so the days of a month always add back to the full cost.
 */
export function recurringShareForDate(dateKey: string, costs: Cost[]): number {
  const paise = Math.round(monthlyRecurringTotal(costs, monthKey(dateKey)) * 100)
  if (paise <= 0) return 0
  const [year, month, day] = dateKey.split('-').map(Number)
  const days = daysInMonth(year ?? 2026, (month ?? 1) - 1)
  const base = Math.floor(paise / days)
  return (base + ((day ?? 1) <= paise - base * days ? 1 : 0)) / 100
}

/** Share of this month's costs that falls on days after `through`, so it is not counted yet. */
export function recurringNotYetCounted(through: string, costs: Cost[]): number {
  const [year, month] = through.split('-').map(Number)
  const last = `${monthKey(through)}-${pad2(daysInMonth(year ?? 2026, (month ?? 1) - 1))}`
  let sum = 0
  for (const date of eachDate(addDays(through, 1), last)) sum += recurringShareForDate(date, costs)
  return roundMoney(sum)
}

export function oneOffCostsForDate(dateKey: string, costs: Cost[]): number {
  return roundMoney(
    costs
      .filter((c) => !c.recurring && c.date === dateKey)
      .reduce((sum, c) => sum + Math.max(0, c.amount), 0),
  )
}

export function shiftsOnDate(shifts: Shift[], dateKey: string): Shift[] {
  return shifts.filter((s) => localDateKey(s.startedAt) === dateKey)
}

export function daySummary(
  dateKey: string,
  shifts: Shift[],
  costs: Cost[],
  settings: FuelSettings,
): DaySummary {
  const dayShifts = shiftsOnDate(shifts, dateKey)
  let payout = 0
  let tips = 0
  let fuel = 0
  let fuelEstimated = false
  let deducted = 0
  let deductedInPayout = 0
  let petrol = 0
  let petrolEstimated = false
  let petrolShifts = 0
  let ev = 0
  let evEstimated = false
  let evShifts = 0
  let hours = 0
  let km = 0

  for (const shift of dayShifts) {
    payout += shift.payout
    tips += shift.tips
    const d = shiftDeduction(shift)
    deducted += d.subtracted
    deductedInPayout += d.alreadyInPayout
    const f = fuelForShift(shift, settings)
    fuel += f.amount
    const estimated = f.estimated && f.amount > 0
    if (estimated) fuelEstimated = true
    if (vehicleOf(shift) === 'ev') {
      ev += f.amount
      evShifts += 1
      if (estimated) evEstimated = true
    } else {
      petrol += f.amount
      petrolShifts += 1
      if (estimated) petrolEstimated = true
    }
    hours += shiftDurationHours(shift.startedAt, shift.endedAt)
    km += shift.km
  }

  const oneOff = oneOffCostsForDate(dateKey, costs)
  const recurring = recurringShareForDate(dateKey, costs)
  const other = roundMoney(oneOff + recurring)
  const gross = roundMoney(payout + tips)
  const net = roundMoney(gross - fuel - deducted - other)

  return {
    date: dateKey,
    gross,
    payout: roundMoney(payout),
    tips: roundMoney(tips),
    fuel: roundMoney(fuel),
    fuelEstimated,
    deducted: roundMoney(deducted),
    deductedInPayout: roundMoney(deductedInPayout),
    petrol: roundMoney(petrol),
    petrolEstimated,
    petrolShifts,
    ev: roundMoney(ev),
    evEstimated,
    evShifts,
    oneOff,
    recurring,
    other,
    net,
    hours: roundHours(hours),
    hourly: hourlyRate(net, hours),
    km: roundMoney(km),
    shiftCount: dayShifts.length,
  }
}

export function roundHours(hours: number): number {
  return Math.round((hours + Number.EPSILON) * 100) / 100
}

export function rangeSummary(
  from: string,
  to: string,
  shifts: Shift[],
  costs: Cost[],
  settings: FuelSettings,
): RangeSummary {
  const dates = eachDate(from, to)
  const days = dates.map((d) => daySummary(d, shifts, costs, settings))
  const sum = days.reduce(
    (acc, day) => {
      acc.gross += day.gross
      acc.payout += day.payout
      acc.tips += day.tips
      acc.fuel += day.fuel
      acc.oneOff += day.oneOff
      acc.recurring += day.recurring
      acc.other += day.other
      acc.net += day.net
      acc.hours += day.hours
      acc.km += day.km
      acc.shiftCount += day.shiftCount
      if (day.shiftCount > 0) acc.workedDays += 1
      if (day.fuelEstimated) acc.fuelEstimated = true
      acc.deducted += day.deducted
      acc.deductedInPayout += day.deductedInPayout
      acc.petrol += day.petrol
      acc.petrolShifts += day.petrolShifts
      acc.ev += day.ev
      acc.evShifts += day.evShifts
      if (day.petrolEstimated) acc.petrolEstimated = true
      if (day.evEstimated) acc.evEstimated = true
      return acc
    },
    {
      gross: 0,
      payout: 0,
      tips: 0,
      fuel: 0,
      fuelEstimated: false,
      deducted: 0,
      deductedInPayout: 0,
      petrol: 0,
      petrolEstimated: false,
      petrolShifts: 0,
      ev: 0,
      evEstimated: false,
      evShifts: 0,
      oneOff: 0,
      recurring: 0,
      other: 0,
      net: 0,
      hours: 0,
      hourly: null as number | null,
      km: 0,
      shiftCount: 0,
      workedDays: 0,
    },
  )

  // One-off costs on rest days inside the range still belong to the period.
  const net = roundMoney(sum.gross - sum.fuel - sum.deducted - sum.other)
  return {
    gross: roundMoney(sum.gross),
    payout: roundMoney(sum.payout),
    tips: roundMoney(sum.tips),
    fuel: roundMoney(sum.fuel),
    fuelEstimated: sum.fuelEstimated,
    deducted: roundMoney(sum.deducted),
    deductedInPayout: roundMoney(sum.deductedInPayout),
    petrol: roundMoney(sum.petrol),
    petrolEstimated: sum.petrolEstimated,
    petrolShifts: sum.petrolShifts,
    ev: roundMoney(sum.ev),
    evEstimated: sum.evEstimated,
    evShifts: sum.evShifts,
    oneOff: roundMoney(sum.oneOff),
    recurring: roundMoney(sum.recurring),
    other: roundMoney(sum.other),
    net,
    hours: roundHours(sum.hours),
    hourly: hourlyRate(net, sum.hours),
    km: roundMoney(sum.km),
    shiftCount: sum.shiftCount,
    workedDays: sum.workedDays,
  }
}

export function slotForHour(hour: number): TimeSlot {
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 16) return 'afternoon'
  if (hour >= 16 && hour < 21) return 'evening'
  return 'night'
}

export function slotForShift(shift: Shift): TimeSlot {
  return slotForHour(new Date(shift.startedAt).getHours())
}

function allocateDayOtherToShifts(
  dateKey: string,
  shifts: Shift[],
  costs: Cost[],
  settings: FuelSettings,
): { shift: Shift; hours: number; net: number }[] {
  const dayShifts = shiftsOnDate(shifts, dateKey)
  const day = daySummary(dateKey, shifts, costs, settings)
  const hours = dayShifts.map((s) => shiftDurationHours(s.startedAt, s.endedAt))
  const totalHours = hours.reduce((a, b) => a + b, 0)

  return dayShifts.map((shift, i) => {
    const h = hours[i] ?? 0
    const weight = totalHours > 0 ? h / totalHours : dayShifts.length > 0 ? 1 / dayShifts.length : 0
    const otherShare = day.other * weight
    const net = roundMoney(shiftDirectNet(shift, settings) - otherShare)
    return { shift, hours: h, net }
  })
}

function addGroup(
  map: Map<string, GroupRate>,
  key: string,
  hours: number,
  net: number,
  shifts: number,
): void {
  const cur = map.get(key) ?? { key, hours: 0, net: 0, hourly: null, shifts: 0 }
  cur.hours += hours
  cur.net += net
  cur.shifts += shifts
  map.set(key, cur)
}

function finalizeGroups(map: Map<string, GroupRate>): GroupRate[] {
  return [...map.values()]
    .map((g) => ({
      ...g,
      hours: roundHours(g.hours),
      net: roundMoney(g.net),
      hourly: hourlyRate(g.net, g.hours),
    }))
    .sort((a, b) => (b.hourly ?? -Infinity) - (a.hourly ?? -Infinity))
}

/**
 * Multi-platform shifts split hours and net equally across the named platforms.
 * Other daily costs are first spread across that day's shifts by hours.
 */
export function platformRates(
  from: string,
  to: string,
  shifts: Shift[],
  costs: Cost[],
  settings: FuelSettings,
): GroupRate[] {
  const map = new Map<string, GroupRate>()
  for (const date of eachDate(from, to)) {
    for (const row of allocateDayOtherToShifts(date, shifts, costs, settings)) {
      const names = row.shift.platforms.length > 0 ? row.shift.platforms : ['Other']
      const n = names.length
      for (const name of names) {
        addGroup(map, name, row.hours / n, row.net / n, 1 / n)
      }
    }
  }
  return finalizeGroups(map)
}

export function slotRates(
  from: string,
  to: string,
  shifts: Shift[],
  costs: Cost[],
  settings: FuelSettings,
): GroupRate[] {
  const map = new Map<string, GroupRate>()
  for (const date of eachDate(from, to)) {
    for (const row of allocateDayOtherToShifts(date, shifts, costs, settings)) {
      if (row.shift.timeApprox) continue
      addGroup(map, slotForShift(row.shift), row.hours, row.net, 1)
    }
  }
  return finalizeGroups(map)
}

/** A comparison is shown only when at least two groups have enough hours to compare. */
export function meaningfulRates(groups: GroupRate[], minHours = 4): GroupRate[] {
  const ready = groups.filter((g) => g.hours >= minHours && g.hourly != null)
  return ready.length >= 2 ? ready : []
}

export interface GoalProgress {
  earned: number
  goal: number
  ratio: number
  reached: boolean
}

export function goalProgress(earned: number, goal: number | null): GoalProgress | null {
  if (goal == null || !(goal > 0)) return null
  return { earned, goal, ratio: Math.min(1, Math.max(0, earned) / goal), reached: earned >= goal }
}

/**
 * Clock bounds for a shift logged only by duration.
 * With a known start, the end moves. Without one, the shift is placed so it ends now
 * and still starts on the chosen date.
 */
export function boundsFromDuration(
  dateKey: string,
  hours: number,
  anchor: { start?: string | null; endNow?: Date | null },
): { startedAt: string; endedAt: string } {
  const ms = Math.round(Math.max(0, hours) * 60) * 60_000
  let start: Date
  if (anchor.start) {
    start = combineLocal(dateKey, anchor.start)
  } else {
    const dayStart = combineLocal(dateKey, '00:00')
    const end = anchor.endNow ?? combineLocal(dateKey, '18:00')
    start = new Date(Math.max(dayStart.getTime(), end.getTime() - ms))
    start.setSeconds(0, 0)
  }
  return { startedAt: start.toISOString(), endedAt: new Date(start.getTime() + ms).toISOString() }
}

export const INSIGHT_MIN_HOURS = 6
export const INSIGHT_MIN_SHIFTS = 2

export type WeeklyInsight =
  | {
      kind: 'platform' | 'slot'
      from: string
      to: string
      best: GroupRate
      other: GroupRate
      close: boolean
      shiftCount: number
    }
  | {
      kind: 'trend'
      from: string
      to: string
      current: RangeSummary
      previous: RangeSummary
      close: boolean
      shiftCount: number
    }

function isClose(a: number, b: number): boolean {
  const gap = Math.abs(a - b)
  return gap < 10 || gap < 0.1 * Math.max(Math.abs(a), Math.abs(b))
}

function insightGroups(groups: GroupRate[]): GroupRate[] {
  return groups.filter((g) => g.hourly != null && g.hours >= INSIGHT_MIN_HOURS && g.shifts >= INSIGHT_MIN_SHIFTS)
}

/** At most one observation about the last 7 days, or null when the data is too thin. */
export function weeklyInsight(today: string, shifts: Shift[], costs: Cost[], settings: FuelSettings): WeeklyInsight | null {
  const from = addDays(today, -6)
  const to = today
  const inWindow = shifts.filter((s) => {
    const key = localDateKey(s.startedAt)
    return key >= from && key <= to
  })

  // Single-platform shifts only: an equal split would blur the comparison.
  const solo = new Map<string, GroupRate>()
  for (const date of eachDate(from, to)) {
    for (const row of allocateDayOtherToShifts(date, shifts, costs, settings)) {
      const name = row.shift.platforms[0]
      if (row.shift.platforms.length === 1 && name) addGroup(solo, name, row.hours, row.net, 1)
    }
  }

  const candidates: ['platform' | 'slot', GroupRate[]][] = [
    ['platform', insightGroups(finalizeGroups(solo))],
    ['slot', insightGroups(slotRates(from, to, shifts, costs, settings))],
  ]
  for (const [kind, groups] of candidates) {
    const best = groups[0]
    const other = groups[groups.length - 1]
    if (groups.length < 2 || !best || !other || best.hourly == null || other.hourly == null) continue
    return {
      kind,
      from,
      to,
      best,
      other,
      close: isClose(best.hourly, other.hourly),
      shiftCount: best.shifts + other.shifts,
    }
  }

  const current = rangeSummary(from, to, shifts, costs, settings)
  const previous = rangeSummary(addDays(from, -7), addDays(from, -1), shifts, costs, settings)
  const enough = (r: RangeSummary) => r.workedDays >= 3 && r.hours >= 12 && r.hourly != null
  if (inWindow.length > 0 && enough(current) && enough(previous)) {
    return {
      kind: 'trend',
      from,
      to,
      current,
      previous,
      close: isClose(current.hourly ?? 0, previous.hourly ?? 0),
      shiftCount: current.shiftCount + previous.shiftCount,
    }
  }
  return null
}
