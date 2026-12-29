import { describe, expect, it } from 'vitest'
import { daySummary, rangeSummary, resolveShiftBounds } from './calc.ts'
import { messages } from './i18n.ts'
import type { Cost, Shift } from './types.ts'

const settings = { mileageKmPerL: 45, petrolPricePerL: 105, evRangeKm: 90, evChargeCost: 45 }

function shift(date: string, start: string, end: string, partial: Partial<Shift>): Shift {
  const b = resolveShiftBounds(date, start, end)
  return { id: crypto.randomUUID(), ...b, platforms: ['Swiggy'], payout: 0, tips: 0, km: 0, fuelMode: 'none', fuelAmount: null, createdAt: b.startedAt, updatedAt: b.startedAt, ...partial }
}

const emi: Cost = { id: 'emi', kind: 'emi', label: '', amount: 3000, recurring: true, date: '2026-03-01' }
const month = ['2026-03-02', '2026-03-03', '2026-03-05', '2026-03-09'].map((d) => shift(d, '10:00', '15:00', { payout: 1200 }))

type Result = { net: number; hours: number; hourly: number | null }
const pick = (r: Result): Result => ({ net: r.net, hours: r.hours, hourly: r.hourly })
const one = (s: Shift, costs: Cost[] = []) => pick(daySummary('2026-03-10', [s], costs, settings))

/** Expected values were worked out by hand. */
const cases: [string, () => Result, Result][] = [
  ['deduction not in payout', () => one(shift('2026-03-10', '10:00', '15:00', { payout: 1000, deduction: 100, deductionInPayout: false })), { net: 900, hours: 5, hourly: 180 }],
  ['deduction already in payout', () => one(shift('2026-03-10', '10:00', '15:00', { payout: 900, deduction: 100, deductionInPayout: true })), { net: 900, hours: 5, hourly: 180 }],
  ['estimated petrol', () => one(shift('2026-03-10', '10:00', '16:00', { payout: 1000, tips: 50, km: 90, fuelMode: 'estimate' })), { net: 840, hours: 6, hourly: 140 }],
  ['estimated EV charging', () => one(shift('2026-03-10', '10:00', '14:00', { payout: 630, km: 60, fuelMode: 'estimate', vehicle: 'ev' })), { net: 600, hours: 4, hourly: 150 }],
  ['overnight shift', () => one(shift('2026-03-10', '21:00', '02:00', { payout: 800, fuelMode: 'actual', fuelAmount: 150 })), { net: 650, hours: 5, hourly: 130 }],
  ['zero hours', () => one(shift('2026-03-10', '10:00', '10:00', { payout: 300 })), { net: 300, hours: 0, hourly: null }],
  ['recurring cost, one day', () => pick(daySummary('2026-03-02', month, [emi], settings)), { net: 1103.22, hours: 5, hourly: 220.64 }],
  ['recurring cost, rest day', () => pick(daySummary('2026-03-04', month, [emi], settings)), { net: -96.78, hours: 0, hourly: null }],
  ['recurring cost, week', () => pick(rangeSummary('2026-03-02', '2026-03-08', month, [emi], settings)), { net: 2922.54, hours: 15, hourly: 194.84 }],
]

describe('worked money examples', () => {
  for (const [name, run, expected] of cases) {
    it(name, () => {
      const actual = run()
      console.log(`${name} | expected ${JSON.stringify(expected)} | actual ${JSON.stringify(actual)}`)
      expect(actual).toEqual(expected)
    })
  }
})

describe('Hindi strings', () => {
  const entries = Object.entries(messages)
  const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

  it('are all present and in Devanagari', () => {
    for (const [key, [, hi]] of entries) {
      if (key === 'switchLang') continue
      expect(hi, key).toMatch(/[\u0900-\u097F]/)
    }
  })

  it('keep the same placeholders', () => {
    for (const [key, [en, hi]] of entries) {
      const extra = key === 'insightBasis' ? ['a', 'b'] : []
      expect(vars(hi), key).toEqual([...vars(en), ...extra].sort())
    }
  })

  it('use Latin letters only for known abbreviations', () => {
    for (const [key, [, hi]] of entries) {
      if (key === 'switchLang') continue
      const latin = hi.replace(/\{\w+\}/g, '').match(/[A-Za-z]+/g) ?? []
      expect(latin.filter((w) => !['EV', 'CSV', 'PPAC', 'Chrome'].includes(w)), key).toEqual([])
    }
  })
})
