export type Lang = 'en' | 'hi'
export type ThemePref = 'light' | 'dark' | 'system'
export type FuelMode = 'actual' | 'estimate' | 'none'
export type Vehicle = 'petrol' | 'ev'
export type CostKind = 'maintenance' | 'recharge' | 'emi' | 'evPlan' | 'fine' | 'other'
export type GoalPeriod = 'day' | 'week'
export type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'night'

/** One "unit" is a litre of petrol or one full EV charge. */
export interface EstimateRate {
  kmPerUnit: number
  pricePerUnit: number
}

export type PriceSource = 'ppac' | 'fuelrate'

export interface PetrolQuote {
  slug: string
  city: string
  state: string
  price: number
  /** Date of the reading, YYYY-MM-DD. */
  asOf: string
  source: PriceSource
  url: string
}

export interface Shift {
  id: string
  startedAt: string
  endedAt: string
  platforms: string[]
  payout: number
  tips: number
  km: number
  fuelMode: FuelMode
  fuelAmount: number | null
  /** Missing on shifts saved before EV support; those are petrol. */
  vehicle?: Vehicle
  /** Rate locked in when the shift was saved, so later price changes leave it alone. */
  estimateRate?: EstimateRate | null
  /** Penalty or other deduction for this shift. */
  deduction?: number
  deductionReason?: string
  /** True when the payout entered is already after this deduction. */
  deductionInPayout?: boolean
  note?: string
  /** True when only the duration was given, so the clock times are a guess. */
  timeApprox?: boolean
  createdAt: string
  updatedAt: string
}

/** One amount of a monthly cost, from `from` (YYYY-MM) until the next period. */
export interface CostPeriod {
  from: string
  amount: number
}

export interface Cost {
  id: string
  kind: CostKind
  label: string
  amount: number
  recurring: boolean
  date: string
  /** Monthly costs only. Missing on costs saved before start months existed. */
  periods?: CostPeriod[]
  /** Monthly costs only. First month the cost no longer applies, YYYY-MM. */
  until?: string
}

export interface Settings {
  lang: Lang
  theme: ThemePref
  mileageKmPerL: number | null
  petrolPricePerL: number | null
  /** Set while the petrol price follows live updates. Null means typed by hand. */
  livePetrol: PetrolQuote | null
  vehicle: Vehicle
  evRangeKm: number | null
  evChargeCost: number | null
  platforms: string[]
  goalPeriod: GoalPeriod | null
  goalAmount: number | null
  onboardingDone: boolean
  lastPlatforms: string[]
  lastFuelMode: FuelMode
}

export interface AppData {
  version: 1
  settings: Settings
  shifts: Shift[]
  costs: Cost[]
  sample: boolean
  timerStartedAt: string | null
}

export interface FuelResult {
  amount: number
  estimated: boolean
  missingInputs: boolean
}

export interface DaySummary {
  date: string
  gross: number
  payout: number
  tips: number
  fuel: number
  fuelEstimated: boolean
  /** Deductions taken off the entered payout. */
  deducted: number
  /** Deductions the payout already excluded. Recorded, never subtracted again. */
  deductedInPayout: number
  petrol: number
  petrolEstimated: boolean
  petrolShifts: number
  ev: number
  evEstimated: boolean
  evShifts: number
  oneOff: number
  recurring: number
  other: number
  net: number
  hours: number
  hourly: number | null
  km: number
  shiftCount: number
}

export interface RangeSummary {
  gross: number
  payout: number
  tips: number
  fuel: number
  fuelEstimated: boolean
  /** Deductions taken off the entered payout. */
  deducted: number
  /** Deductions the payout already excluded. Recorded, never subtracted again. */
  deductedInPayout: number
  petrol: number
  petrolEstimated: boolean
  petrolShifts: number
  ev: number
  evEstimated: boolean
  evShifts: number
  oneOff: number
  recurring: number
  other: number
  net: number
  hours: number
  hourly: number | null
  km: number
  shiftCount: number
  workedDays: number
}

export interface GroupRate {
  key: string
  hours: number
  net: number
  hourly: number | null
  shifts: number
}
