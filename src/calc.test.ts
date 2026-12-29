import { describe, expect, it } from 'vitest'
import {
  daySummary,
  fuelForShift,
  hourlyRate,
  meaningfulRates,
  platformRates,
  rangeSummary,
  recurringShareForDate,
  resolveShiftBounds,
  shiftDurationHours,
  slotRates,
} from './calc.ts'
import type { Cost, Settings, Shift } from './types.ts'

const settings: Pick<Settings, 'mileageKmPerL' | 'petrolPricePerL'> = {
  mileageKmPerL: 40,
  petrolPricePerL: 100,
}

function shift(partial: Partial<Shift> & Pick<Shift, 'startedAt' | 'endedAt'>): Shift {
  return {
    id: partial.id ?? crypto.randomUUID(),
    platforms: partial.platforms ?? ['Swiggy'],
    payout: partial.payout ?? 0,
    tips: partial.tips ?? 0,
    km: partial.km ?? 0,
    fuelMode: partial.fuelMode ?? 'none',
    fuelAmount: partial.fuelAmount ?? null,
    createdAt: partial.createdAt ?? partial.startedAt,
    updatedAt: partial.updatedAt ?? partial.startedAt,
    startedAt: partial.startedAt,
    endedAt: partial.endedAt,
  }
}

describe('hours', () => {
  it('returns zero hours when start and end are the same', () => {
    const t = '2026-03-10T10:00:00.000Z'
    expect(shiftDurationHours(t, t)).toBe(0)
    expect(hourlyRate(500, 0)).toBeNull()
  })

  it('counts a shift that runs past midnight as the overnight duration', () => {
    const bounds = resolveShiftBounds('2026-03-10', '22:00', '02:00')
    expect(shiftDurationHours(bounds.startedAt, bounds.endedAt)).toBe(4)
    expect(new Date(bounds.endedAt).getDate()).toBe(11)
  })

  it('does not treat a same-day end after start as overnight', () => {
    const bounds = resolveShiftBounds('2026-03-10', '09:00', '13:30')
    expect(shiftDurationHours(bounds.startedAt, bounds.endedAt)).toBe(4.5)
  })

  it('keeps equal start and end as zero hours, not a 24-hour shift', () => {
    const bounds = resolveShiftBounds('2026-03-10', '14:00', '14:00')
    expect(shiftDurationHours(bounds.startedAt, bounds.endedAt)).toBe(0)
  })
})

describe('fuel', () => {
  it('uses the entered petrol amount and ignores km when fuel is actual', () => {
    const result = fuelForShift(
      { fuelMode: 'actual', fuelAmount: 250, km: 80 },
      settings,
    )
    expect(result.amount).toBe(250)
    expect(result.estimated).toBe(false)
  })

  it('estimates petrol from km, mileage and price, and labels it as an estimate', () => {
    const result = fuelForShift(
      { fuelMode: 'estimate', fuelAmount: 999, km: 80 },
      settings,
    )
    // 80 km / 40 km per litre * ₹100 = ₹200. The leftover actual amount is ignored.
    expect(result.amount).toBe(200)
    expect(result.estimated).toBe(true)
  })

  it('never adds estimated fuel on top of an actual petrol entry', () => {
    const actual = fuelForShift({ fuelMode: 'actual', fuelAmount: 180, km: 80 }, settings)
    const estimate = fuelForShift({ fuelMode: 'estimate', fuelAmount: null, km: 80 }, settings)
    expect(actual.amount).toBe(180)
    expect(estimate.amount).toBe(200)
    expect(actual.amount + estimate.amount).not.toBe(actual.amount)
  })

  it('returns a missing-inputs estimate of zero when mileage or price is unset', () => {
    const result = fuelForShift(
      { fuelMode: 'estimate', fuelAmount: null, km: 50 },
      { mileageKmPerL: null, petrolPricePerL: 100 },
    )
    expect(result.amount).toBe(0)
    expect(result.estimated).toBe(true)
    expect(result.missingInputs).toBe(true)
  })
})

describe('zero hours day', () => {
  it('keeps net earnings but leaves the hourly rate empty when hours are zero', () => {
    const s = shift({
      startedAt: new Date(2026, 2, 10, 10, 0).toISOString(),
      endedAt: new Date(2026, 2, 10, 10, 0).toISOString(),
      payout: 400,
      fuelMode: 'actual',
      fuelAmount: 50,
    })
    const day = daySummary('2026-03-10', [s], [], settings)
    expect(day.hours).toBe(0)
    expect(day.net).toBe(350)
    expect(day.hourly).toBeNull()
  })
})

describe('multi-platform shifts', () => {
  it('splits hours and net equally so platform totals add back to the shift', () => {
    const bounds = resolveShiftBounds('2026-03-10', '18:00', '22:00')
    const s = shift({
      ...bounds,
      platforms: ['Swiggy', 'Zomato'],
      payout: 800,
      tips: 40,
      fuelMode: 'actual',
      fuelAmount: 140,
    })
    const rates = platformRates('2026-03-10', '2026-03-10', [s], [], settings)
    const hours = rates.reduce((sum, r) => sum + r.hours, 0)
    const net = rates.reduce((sum, r) => sum + r.net, 0)
    expect(hours).toBe(4)
    expect(net).toBe(700)
    expect(rates).toHaveLength(2)
    expect(rates[0]?.hours).toBe(2)
    expect(rates[1]?.hours).toBe(2)
  })
})

describe('recurring costs', () => {
  const emi: Cost = {
    id: 'emi',
    kind: 'emi',
    label: 'Bike EMI',
    amount: 3000,
    recurring: true,
    date: '2026-03-01',
  }

  it('spreads a monthly cost over every day of the month, rest days included', () => {
    const shifts = [
      shift({
        startedAt: new Date(2026, 2, 2, 10, 0).toISOString(),
        endedAt: new Date(2026, 2, 2, 14, 0).toISOString(),
        payout: 500,
      }),
      shift({
        startedAt: new Date(2026, 2, 4, 10, 0).toISOString(),
        endedAt: new Date(2026, 2, 4, 14, 0).toISOString(),
        payout: 500,
      }),
    ]
    // March has 31 days. ₹3000 is 300000 paise: 13 days get ₹96.78 and 18 get ₹96.77.
    expect(recurringShareForDate('2026-03-02', [emi])).toBe(96.78)
    expect(recurringShareForDate('2026-03-03', [emi])).toBe(96.78)
    expect(recurringShareForDate('2026-03-14', [emi])).toBe(96.77)

    const month = rangeSummary('2026-03-01', '2026-03-31', shifts, [emi], settings)
    expect(month.recurring).toBe(3000)
    expect(month.net).toBe(-2000)
  })

  it('still charges the daily share when the month has no shifts yet', () => {
    expect(recurringShareForDate('2026-03-08', [emi])).toBe(96.78)
  })

  it('counts a one-off fine on its own date, including a rest day', () => {
    const fine: Cost = {
      id: 'fine',
      kind: 'fine',
      label: 'Fine',
      amount: 200,
      recurring: false,
      date: '2026-03-03',
    }
    const day = daySummary('2026-03-03', [], [fine], settings)
    expect(day.oneOff).toBe(200)
    expect(day.net).toBe(-200)
  })
})

describe('comparisons', () => {
  it('hides platform comparison until two platforms have enough hours', () => {
    const a = resolveShiftBounds('2026-03-10', '10:00', '12:00')
    const rates = platformRates(
      '2026-03-10',
      '2026-03-10',
      [shift({ ...a, platforms: ['Swiggy'], payout: 300 })],
      [],
      settings,
    )
    expect(meaningfulRates(rates)).toEqual([])
  })

  it('groups overnight work into the night slot by start time', () => {
    const bounds = resolveShiftBounds('2026-03-10', '22:30', '01:30')
    const rates = slotRates(
      '2026-03-10',
      '2026-03-10',
      [shift({ ...bounds, payout: 400, platforms: ['Zepto'] })],
      [],
      settings,
    )
    expect(rates[0]?.key).toBe('night')
    expect(rates[0]?.hours).toBe(3)
  })
})
