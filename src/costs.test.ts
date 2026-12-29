import { describe, expect, it } from 'vitest'
import {
  addDays,
  changeMonthlyCost,
  correctMonthlyCost,
  daySummary,
  daysInMonth,
  eachDate,
  rangeSummary,
  recurringAmountInMonth,
  recurringNotYetCounted,
  recurringShareForDate,
  resolveShiftBounds,
  startOfWeekMonday,
  stopMonthlyCost,
  withMonthlyStart,
} from './calc.ts'
import { parseBackup } from './store.ts'
import type { Cost, Shift } from './types.ts'

const settings = { mileageKmPerL: 45, petrolPricePerL: 105 }
const emi = (amount: number, id = 'emi'): Cost => ({ id, kind: 'emi', label: '', amount, recurring: true, date: '2026-01-01' })

function shift(date: string, payout = 1000): Shift {
  const b = resolveShiftBounds(date, '10:00', '15:00')
  return { id: date, ...b, platforms: ['Swiggy'], payout, tips: 0, km: 0, fuelMode: 'none', fuelAmount: null, createdAt: b.startedAt, updatedAt: b.startedAt }
}

const monthEnd = (ym: string) => `${ym}-${String(daysInMonth(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1)).padStart(2, '0')}`
const sumShares = (ym: string, costs: Cost[]) =>
  eachDate(`${ym}-01`, monthEnd(ym)).reduce((sum, d) => sum + Math.round(recurringShareForDate(d, costs) * 100), 0)

describe('monthly costs by calendar day', () => {
  it('charges only one day of the cost on the 1st', () => {
    // ₹3000 over 31 days: the first 13 days carry ₹96.78.
    const day = daySummary('2026-03-01', [shift('2026-03-01')], [emi(3000)], settings)
    expect(day.recurring).toBe(96.78)
    expect(day.net).toBe(903.22)
    expect(recurringNotYetCounted('2026-03-01', [emi(3000)])).toBe(2903.22)
  })

  it('uses 28 days in February and 29 in a leap year', () => {
    expect(recurringShareForDate('2026-02-01', [emi(2800)])).toBe(100)
    expect(recurringShareForDate('2028-02-01', [emi(2900)])).toBe(100)
    expect(sumShares('2026-02', [emi(3000)])).toBe(300000)
    expect(sumShares('2028-02', [emi(3000)])).toBe(300000)
  })

  it('charges rest days and never loses or repeats a paisa', () => {
    for (const ym of ['2026-01', '2026-02', '2026-04', '2026-12']) {
      expect(sumShares(ym, [emi(3000), emi(499.99, 'plan')])).toBe(349999)
    }
    const rest = daySummary('2026-03-03', [shift('2026-03-02')], [emi(3000)], settings)
    expect(rest.shiftCount).toBe(0)
    expect(rest.net).toBe(-96.78)
  })

  it('applies a cost added or changed mid-month to every day of that month', () => {
    const shifts = [shift('2026-03-02'), shift('2026-03-20')]
    const before = daySummary('2026-03-02', shifts, [emi(3000)], settings).net
    const after = daySummary('2026-03-02', shifts, [emi(1500)], settings).net
    expect(before).toBe(903.22)
    expect(after).toBe(951.61)
    expect(rangeSummary('2026-03-01', '2026-03-31', shifts, [emi(1500)], settings).recurring).toBe(1500)
  })

  it('does not move other days when a shift is added later', () => {
    const costs = [emi(3000)]
    const before = daySummary('2026-03-02', [shift('2026-03-02')], costs, settings).recurring
    const after = daySummary('2026-03-02', [shift('2026-03-02'), shift('2026-03-01')], costs, settings).recurring
    expect(after).toBe(before)
  })

  it('reconciles days, weeks and a completed month', () => {
    const costs = [emi(3000)]
    const shifts = ['2026-03-01', '2026-03-02', '2026-03-15', '2026-03-31'].map((d) => shift(d))
    const days = eachDate('2026-03-01', '2026-03-31').map((d) => daySummary(d, shifts, costs, settings))
    const month = rangeSummary('2026-03-01', '2026-03-31', shifts, costs, settings)
    expect(month.recurring).toBe(3000)
    expect(Math.round(days.reduce((s, d) => s + d.net, 0) * 100)).toBe(Math.round(month.net * 100))

    // Weeks that spill into February and April still add up: March days once, plus the neighbouring days.
    let spilled = 0
    for (let start = startOfWeekMonday('2026-03-01'); start <= '2026-03-31'; start = addDays(start, 7)) {
      spilled += rangeSummary(start, addDays(start, 6), shifts, costs, settings).recurring
    }
    const outside = [...eachDate('2026-02-23', '2026-02-28'), ...eachDate('2026-04-01', '2026-04-05')]
      .reduce((s, d) => s + recurringShareForDate(d, costs), 0)
    expect(Math.round(spilled * 100)).toBe(Math.round((3000 + outside) * 100))
  })

  it('counts a completed month in full and leaves nothing unassigned', () => {
    expect(recurringNotYetCounted('2026-03-31', [emi(3000)])).toBe(0)
    const mid = rangeSummary('2026-03-01', '2026-03-15', [shift('2026-03-02')], [emi(3000)], settings)
    expect(mid.recurring).toBe(1451.68)
    expect(Math.round((mid.recurring + recurringNotYetCounted('2026-03-15', [emi(3000)])) * 100)).toBe(300000)
  })
})

describe('monthly cost history', () => {
  const started = () => withMonthlyStart(emi(3000), '2026-06')

  it('does not apply a cost to months before it starts', () => {
    const cost = started()
    expect(recurringAmountInMonth(cost, '2026-05')).toBe(0)
    expect(recurringShareForDate('2026-05-31', [cost])).toBe(0)
    expect(recurringAmountInMonth(cost, '2026-06')).toBe(3000)
    expect(rangeSummary('2026-06-01', '2026-06-30', [shift('2026-06-02')], [cost], settings).recurring).toBe(3000)
  })

  it('keeps earlier months when the amount changes later', () => {
    const changed = changeMonthlyCost(started(), '2026-08', 3600)
    expect(recurringAmountInMonth(changed, '2026-06')).toBe(3000)
    expect(recurringAmountInMonth(changed, '2026-07')).toBe(3000)
    expect(recurringAmountInMonth(changed, '2026-08')).toBe(3600)
    expect(rangeSummary('2026-06-01', '2026-06-30', [shift('2026-06-02')], [changed], settings).net).toBe(-2000)
  })

  it('lets a second change in the same month replace that month only', () => {
    const once = changeMonthlyCost(started(), '2026-08', 3600)
    const twice = changeMonthlyCost(once, '2026-08', 3300)
    expect(twice.periods).toEqual([
      { from: '2026-06', amount: 3000 },
      { from: '2026-08', amount: 3300 },
    ])
    expect(recurringAmountInMonth(twice, '2026-07')).toBe(3000)
    expect(recurringAmountInMonth(twice, '2026-08')).toBe(3300)
  })

  it('stops a cost from the current month and keeps earlier months', () => {
    const stopped = stopMonthlyCost(changeMonthlyCost(started(), '2026-08', 3600), '2026-09')
    expect(recurringAmountInMonth(stopped, '2026-08')).toBe(3600)
    expect(recurringAmountInMonth(stopped, '2026-09')).toBe(0)
    expect(rangeSummary('2026-09-01', '2026-09-30', [shift('2026-09-02')], [stopped], settings).recurring).toBe(0)
  })

  it('corrects a typing mistake in every month the cost already covered', () => {
    const wrong = withMonthlyStart(emi(30000), '2026-06')
    const fixed = correctMonthlyCost(changeMonthlyCost(wrong, '2026-08', 3600), 3000)
    expect(recurringAmountInMonth(fixed, '2026-06')).toBe(3000)
    expect(recurringAmountInMonth(fixed, '2026-08')).toBe(3000)
  })

  it('keeps a cost with no start month on every month, as before', () => {
    const legacy = emi(3000)
    expect(recurringAmountInMonth(legacy, '2025-01')).toBe(3000)
    expect(rangeSummary('2026-01-01', '2026-01-31', [shift('2026-01-10')], [legacy], settings).recurring).toBe(3000)
  })

  it('reconciles a week that crosses a month boundary to the paisa', () => {
    const cost = changeMonthlyCost(started(), '2026-08', 3100)
    // Week of 27 July 2026 is 27 July–2 August. July still has ₹3000, August has ₹3100.
    const from = '2026-07-27'
    const to = '2026-08-02'
    const days = eachDate(from, to)
    const dayPaise = days.reduce((sum, date) => sum + Math.round(recurringShareForDate(date, [cost]) * 100), 0)
    const week = rangeSummary(from, to, [shift('2026-07-28'), shift('2026-08-01')], [cost], settings)
    expect(dayPaise).toBe(Math.round(week.recurring * 100))
    const july = rangeSummary('2026-07-01', '2026-07-31', [], [cost], settings)
    const august = rangeSummary('2026-08-01', '2026-08-31', [], [cost], settings)
    expect(july.recurring).toBe(3000)
    expect(august.recurring).toBe(3100)
    const julyDays = eachDate('2026-07-27', '2026-07-31').reduce((sum, date) => sum + Math.round(recurringShareForDate(date, [cost]) * 100), 0)
    const augustDays = eachDate('2026-08-01', '2026-08-02').reduce((sum, date) => sum + Math.round(recurringShareForDate(date, [cost]) * 100), 0)
    expect(julyDays + augustDays).toBe(dayPaise)
  })

  it('loads an old backup with no start month and writes the history back out', () => {
    const raw = {
      version: 1,
      settings: { onboardingDone: true, lang: 'en', theme: 'light', platforms: ['Swiggy'] },
      shifts: [],
      costs: [{ id: 'emi', kind: 'emi', label: '', amount: 3000, recurring: true, date: '2026-03-01' }],
      sample: false,
      timerStartedAt: null,
    }
    const loaded = parseBackup(JSON.stringify(raw))!
    expect(loaded.costs[0]?.periods).toEqual([{ from: '0001-01', amount: 3000 }])
    expect(recurringAmountInMonth(loaded.costs[0]!, '2025-12')).toBe(3000)
    const again = parseBackup(JSON.stringify(loaded))!
    expect(again.costs[0]?.periods).toEqual(loaded.costs[0]?.periods)
  })
})
