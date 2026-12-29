import { describe, expect, it } from 'vitest'
import { breakdown, keptPercent } from './breakdown.ts'
import {
  boundsFromDuration,
  daySummary,
  fuelForShift,
  goalProgress,
  localDateKey,
  lockEstimateRates,
  platformRates,
  rangeSummary,
  resolveShiftBounds,
  shiftDeduction,
  shiftDirectNet,
  shiftDurationHours,
  slotRates,
  weeklyInsight,
} from './calc.ts'
import { blankDraft, draftToShift, editDraft, newDraft, previewShift, setClock, setHours, validateDraft } from './draft.ts'
import { buildCsv } from './export.ts'
import { formatDateLong, formatDateNumeric, formatDay, formatMoney } from './format.ts'
import { fetchPrices, FUELRATE_URL, mergeQuotes, parseFuelRate, parsePpac, searchCities } from './petrol.ts'
import { buildSampleData } from './sample.ts'
import { emptyData, parseBackup } from './store.ts'
import type { AppData, Cost, Shift } from './types.ts'

const settings = { mileageKmPerL: 40, petrolPricePerL: 100, evRangeKm: 80, evChargeCost: 40 }

function shift(date: string, partial: Partial<Shift> = {}, start = '12:00', end = '16:00'): Shift {
  const b = resolveShiftBounds(date, start, end)
  return {
    id: crypto.randomUUID(),
    ...b,
    platforms: ['Swiggy'],
    payout: 600,
    tips: 0,
    km: 0,
    fuelMode: 'none',
    fuelAmount: null,
    createdAt: b.startedAt,
    updatedAt: b.startedAt,
    ...partial,
  }
}

const withShifts = (...shifts: Shift[]): AppData => ({ ...emptyData(), shifts })

describe('deductions', () => {
  const cut = shift('2026-03-10', { payout: 800, tips: 50, fuelMode: 'actual', fuelAmount: 150, deduction: 60, deductionInPayout: false })
  const already = shift('2026-03-11', { payout: 740, deduction: 40, deductionInPayout: true })

  it('subtracts a deduction that was not in the payout', () => {
    expect(shiftDirectNet(cut, settings)).toBe(640)
    const day = daySummary('2026-03-10', [cut], [], settings)
    expect(day.deducted).toBe(60)
    expect(day.net).toBe(640)
    expect(day.hourly).toBe(160)
  })

  it('never subtracts a deduction the payout already excluded', () => {
    expect(shiftDeduction(already)).toEqual({ subtracted: 0, alreadyInPayout: 40 })
    expect(shiftDirectNet(already, settings)).toBe(740)
    const day = daySummary('2026-03-11', [already], [], settings)
    expect(day.net).toBe(740)
    expect(day.deductedInPayout).toBe(40)
  })

  it('totals both kinds over a week and keeps them apart', () => {
    const week = rangeSummary('2026-03-09', '2026-03-15', [cut, already], [], settings)
    expect(week.deducted).toBe(60)
    expect(week.deductedInPayout).toBe(40)
    expect(week.net).toBe(1380)
  })

  it('carries deductions into platform rates', () => {
    expect(platformRates('2026-03-10', '2026-03-10', [cut], [], settings)[0]?.net).toBe(640)
  })

  it('ignores negative or invalid amounts', () => {
    expect(shiftDeduction({ deduction: -20 }).subtracted).toBe(0)
    expect(shiftDeduction({ deduction: Number.NaN }).subtracted).toBe(0)
    expect(shiftDeduction({}).subtracted).toBe(0)
  })

  it('requires an answer before saving and leaves it out of the preview until then', () => {
    const data = emptyData()
    const d = { ...blankDraft('2026-03-10'), platforms: ['Swiggy'], payout: '500', hours: 4, deduction: '50' }
    const now = new Date(2026, 2, 10, 20)
    expect(validateDraft(d, data.settings)).toBe('needDeductionAnswer')
    expect(shiftDirectNet(previewShift(d, data.settings, now), settings)).toBe(500)
    const answered = draftToShift({ ...d, deductionInPayout: false, deductionReason: ' Late ' }, data.settings, now)
    expect(answered.deductionReason).toBe('Late')
    expect(shiftDirectNet(answered, settings)).toBe(450)
    expect(editDraft(answered, data.settings).deductionInPayout).toBe(false)
  })
})

describe('EV charging and locked rates', () => {
  const ev = shift('2026-03-10', { vehicle: 'ev', fuelMode: 'estimate', km: 60 })

  it('estimates charging from range and charge cost', () => {
    expect(fuelForShift(ev, settings)).toEqual({ amount: 30, estimated: true, missingInputs: false })
    expect(fuelForShift(ev, { mileageKmPerL: 40, petrolPricePerL: 100 }).missingInputs).toBe(true)
  })

  it('splits petrol and charging in summaries', () => {
    const petrol = shift('2026-03-10', { fuelMode: 'actual', fuelAmount: 100 })
    const day = daySummary('2026-03-10', [ev, petrol], [], settings)
    expect([day.ev, day.petrol, day.fuel]).toEqual([30, 100, 130])
    expect(day.evEstimated).toBe(true)
    expect(day.petrolEstimated).toBe(false)
  })

  it('keeps old estimates when the price changes', () => {
    const old = shift('2026-03-10', { fuelMode: 'estimate', km: 40 })
    const [locked] = lockEstimateRates([old], settings)
    expect(fuelForShift(locked!, { ...settings, petrolPricePerL: 120 }).amount).toBe(100)
  })
})

describe('breakdown', () => {
  it('hides zero rows', () => {
    const day = daySummary('2026-03-10', [shift('2026-03-10')], [], settings)
    expect(breakdown(day, 'en', 'petrol').map((s) => s.kind)).toEqual(['in', 'out'])
  })

  it('shows deductions as their own row', () => {
    const day = daySummary('2026-03-10', [shift('2026-03-10', { deduction: 50 })], [], settings)
    expect(breakdown(day, 'en', 'petrol').find((s) => s.kind === 'deduction')?.amount).toBe(-50)
    expect(keptPercent(day)).toBe(92)
  })

  it('rounds rows so they add up to take-home', () => {
    const s = shift('2026-03-10', { payout: 500.4, tips: 20.4, fuelMode: 'actual', fuelAmount: 100.6, deduction: 10.6 })
    const costs: Cost[] = [{ id: 'c', kind: 'emi', label: '', amount: 33.4, recurring: false, date: '2026-03-10' }]
    const rows = breakdown(daySummary('2026-03-10', [s], costs, settings), 'en', 'petrol')
    const total = rows.slice(0, -1).reduce((sum, r) => sum + r.shown, 0)
    expect(total).toBe(rows.at(-1)?.shown)
  })

  it('has no kept share when costs exceed earnings', () => {
    expect(keptPercent({ gross: 100, net: -5 })).toBeNull()
    expect(keptPercent({ gross: 0, net: 0 })).toBeNull()
  })
})

describe('goal', () => {
  it('is off without a goal', () => {
    expect(goalProgress(500, null)).toBeNull()
    expect(goalProgress(500, 0)).toBeNull()
  })
  it('clamps progress between 0 and 1', () => {
    expect(goalProgress(250, 1000)).toMatchObject({ ratio: 0.25, reached: false })
    expect(goalProgress(-100, 1000)?.ratio).toBe(0)
    expect(goalProgress(1500, 1000)).toMatchObject({ ratio: 1, reached: true })
  })
})

describe('weekly insight', () => {
  const today = '2026-03-15'
  const a = (d: string, payout = 600) => shift(d, { platforms: ['Zomato'], payout })
  const b = (d: string, payout = 400) => shift(d, { platforms: ['Swiggy'], payout })

  it('stays hidden with too little data', () => {
    expect(weeklyInsight(today, [], [], settings)).toBeNull()
    expect(weeklyInsight(today, [a('2026-03-14'), b('2026-03-13')], [], settings)).toBeNull()
  })

  it('compares two platforms', () => {
    const ins = weeklyInsight(today, [a('2026-03-15'), a('2026-03-14'), b('2026-03-13'), b('2026-03-12')], [], settings)
    expect(ins).toMatchObject({ kind: 'platform', close: false, shiftCount: 4, from: '2026-03-09' })
    if (ins?.kind === 'platform') expect([ins.best.key, ins.best.hourly, ins.other.hourly]).toEqual(['Zomato', 150, 100])
  })

  it('calls small gaps about the same', () => {
    const ins = weeklyInsight(today, [a('2026-03-15'), a('2026-03-14'), b('2026-03-13', 580), b('2026-03-12', 580)], [], settings)
    expect(ins?.close).toBe(true)
  })

  it('does not compare platforms from split shifts', () => {
    const both = ['2026-03-15', '2026-03-14', '2026-03-13'].map((d) => shift(d, { platforms: ['A', 'B'] }))
    expect(weeklyInsight(today, both, [], settings)).toBeNull()
  })

  it('falls back to time of day, ignoring guessed times', () => {
    const eve = (d: string, timeApprox = false) => shift(d, { payout: 800, timeApprox }, '17:00', '21:00')
    const base = [b('2026-03-15'), b('2026-03-14')]
    expect(weeklyInsight(today, [...base, eve('2026-03-13'), eve('2026-03-12')], [], settings)?.kind).toBe('slot')
    expect(weeklyInsight(today, [...base, eve('2026-03-13', true), eve('2026-03-12', true)], [], settings)).toBeNull()
  })

  it('falls back to the previous week', () => {
    const days = ['2026-03-15', '2026-03-14', '2026-03-13'].map((d) => b(d, 600))
    const prev = ['2026-03-08', '2026-03-07', '2026-03-06'].map((d) => b(d, 400))
    expect(weeklyInsight(today, [...days, ...prev], [], settings)?.kind).toBe('trend')
  })

  it('has enough data in the sample on any weekday', () => {
    for (let i = 0; i < 7; i++) {
      const now = new Date(2026, 2, 1 + i, 12)
      const s = buildSampleData('en', 'petrol', now)
      expect(weeklyInsight(localDateKey(now), s.shifts, s.costs, s.settings)?.kind).toBe('platform')
    }
  })
})

describe('quick logging', () => {
  const last = shift('2026-03-09', { platforms: ['Zomato'], tips: 40, fuelMode: 'actual', fuelAmount: 120, deduction: 30, note: 'x' })

  it('prefills routine fields and never payout, tips or deductions', () => {
    const d = newDraft(withShifts(last), '2026-03-10', undefined, new Date(2026, 2, 10, 18))
    expect(d).toMatchObject({ platforms: ['Zomato'], hours: 4, fuelAmount: '120', payout: '', tips: '', deduction: '', note: '', start: '12:00' })
    expect(d.prefilled).toEqual(['platforms', 'hours', 'fuel'])
    expect(d.fuelConfirmed).toBe(false)
  })

  it('will not save a copied running cost until it is confirmed', () => {
    const data = withShifts(last)
    const d = { ...newDraft(data, '2026-03-10', undefined, new Date(2026, 2, 10, 18)), payout: '500' }
    expect(validateDraft(d, data.settings)).toBe('needFuelConfirm')
    expect(validateDraft({ ...d, fuelConfirmed: true }, data.settings)).toBeNull()
    expect(validateDraft({ ...d, fuelAmount: '90', fuelConfirmed: true }, data.settings)).toBeNull()
  })

  it('does not reuse the clock time for a second shift on the same day', () => {
    expect(newDraft(withShifts(last), '2026-03-09', undefined, new Date(2026, 2, 9, 20)).start).toBe('')
  })

  it('does not copy petrol spend onto an EV', () => {
    const data = withShifts(last)
    data.settings.vehicle = 'ev'
    expect(newDraft(data, '2026-03-10').fuelAmount).toBe('')
  })

  it('marks duration-only shifts so they stay out of time-of-day comparisons', () => {
    const d = { ...blankDraft('2026-03-10'), platforms: ['Swiggy'], payout: '500' }
    setHours(d, 5)
    const s = draftToShift(d, emptyData().settings, new Date(2026, 2, 10, 2))
    expect(s.timeApprox).toBe(true)
    expect(localDateKey(s.startedAt)).toBe('2026-03-10')
    expect(shiftDurationHours(s.startedAt, s.endedAt)).toBe(5)
    expect(slotRates('2026-03-10', '2026-03-10', [s], [], settings)).toEqual([])
  })

  it('derives the other clock time from the duration', () => {
    const d = { ...blankDraft('2026-03-10'), hours: 4 }
    setClock(d, '', '18:00')
    expect(d.start).toBe('14:00')
    setHours(d, 12)
    expect(d.end).toBe('02:00')
    const b = boundsFromDuration(d.date, d.hours, { start: d.start })
    expect(shiftDurationHours(b.startedAt, b.endedAt)).toBe(12)
  })

  it('uses the timer for hours', () => {
    const d = newDraft(withShifts(last), '2026-03-10', { startedAt: new Date(2026, 2, 10, 9).toISOString(), now: new Date(2026, 2, 10, 11, 30) })
    expect(d).toMatchObject({ hours: 2.5, start: '09:00', end: '11:30' })
    expect(d.prefilled).not.toContain('hours')
  })
})

describe('data in and out', () => {
  it('loads a v1 backup', () => {
    const v1 = {
      version: 1,
      settings: { lang: 'hi', theme: 'dark', mileageKmPerL: 40, petrolPricePerL: 100, platforms: ['Swiggy'], goalPeriod: 'week', goalAmount: 5000, onboardingDone: true, lastPlatforms: ['Swiggy'], lastFuelMode: 'estimate' },
      shifts: [shift('2026-03-10', { fuelMode: 'estimate', km: 40 })],
      costs: [],
      sample: false,
      timerStartedAt: null,
    }
    const data = parseBackup(JSON.stringify(v1))!
    expect(data.settings).toMatchObject({ lang: 'hi', vehicle: 'petrol', livePetrol: null, goalPeriod: 'week' })
    expect(daySummary('2026-03-10', data.shifts, data.costs, data.settings).net).toBe(500)
  })

  it('round-trips a backup unchanged', () => {
    const data = buildSampleData('en')
    expect(parseBackup(JSON.stringify(data))).toEqual(data)
  })

  it('refuses corrupt, unrelated or partly damaged backups', () => {
    const data = buildSampleData('en')
    const raw = JSON.stringify(data)
    expect(parseBackup(raw.slice(0, 200))).toBeNull()
    expect(parseBackup('{"name":"photos"}')).toBeNull()
    data.shifts[0]!.startedAt = 'broken'
    expect(parseBackup(JSON.stringify(data))).toBeNull()
  })

  it('exports CSV safely', () => {
    const data = withShifts(shift('2026-03-10', { payout: 50, fuelMode: 'actual', fuelAmount: 80, note: '=1+1', deduction: 10, deductionReason: 'late, again' }))
    const [head, row] = buildCsv(data).split('\r\n')
    expect(head).toContain('deduction_already_in_payout')
    expect(row).toContain('10/03/2026')
    expect(row).toContain('"late, again",no,-40,\'=1+1')
  })
})

describe('formats', () => {
  it('writes dates day first', () => {
    expect(formatDay('2026-03-05', 'en')).toBe('5 Mar')
    expect(formatDateLong('2026-03-05', 'en')).toBe('Thu, 5 Mar')
    expect(formatDateNumeric('2026-03-05')).toBe('05/03/2026')
  })
  it('never shows a signed zero', () => {
    expect(formatMoney(-0.2, 'en', true)).toBe('₹0')
    expect(formatMoney(125000, 'en')).toBe('₹1,25,000')
  })
})

describe('live petrol prices', () => {
  const today = '2026-03-10'
  const city = (name: string, price: number, as_of = today, url = '/petrol/x') => ({ name, state: 'S', fuels: { petrol: { price, as_of, url } } })
  const wide = { units: { petrol: '/L' }, cities: { delhi: city('Delhi', 95), pune: city('Pune', 104, today, 'https://evil.test/'), old: city('Old', 100, '2026-03-01'), bad: city('Bad', 5) } }
  const official = { success: true, data: { date: today, petrol: { delhi: 94.77 } } }

  it('drops stale or implausible readings and foreign links', () => {
    const q = parseFuelRate(wide, today)
    expect(q.map((x) => x.slug)).toEqual(['delhi', 'pune'])
    expect(q[1]?.url).toBe('https://fuelrate.in/')
  })

  it('prefers the official price on the same day', () => {
    const q = mergeQuotes(parseFuelRate(wide, today), parsePpac(official, today))
    expect(q.find((x) => x.slug === 'delhi')?.source).toBe('ppac')
    expect(searchCities(q, 'पुणे')).toHaveLength(1)
  })

  it('lists cities alphabetically in the language shown', () => {
    const cities = { pune: city('Pune', 104), chennai: city('Chennai', 101), cuttack: city('Cuttack', 103), agra: city('Agra', 95) }
    const q = parseFuelRate({ units: { petrol: '/L' }, cities }, today)
    const slugs = (query: string, lang: 'en' | 'hi') => searchCities(q, query, lang).map((x) => x.slug)
    expect(slugs('', 'en')).toEqual(['agra', 'chennai', 'cuttack', 'pune'])
    expect(slugs('c', 'en')).toEqual(['chennai', 'cuttack'])
    // आगरा, कटक, चेन्नई, पुणे
    expect(slugs('', 'hi')).toEqual(['agra', 'cuttack', 'chennai', 'pune'])
    expect(q[0]?.slug).toBe('pune')
  })

  it('survives one or both feeds failing', async () => {
    const now = new Date(2026, 2, 10)
    const onlyOfficial = (async (url: string) => (url === FUELRATE_URL ? new Response('', { status: 500 }) : Response.json(official))) as typeof fetch
    expect((await fetchPrices(null, now, onlyOfficial))?.complete).toBe(false)
    const down = (async () => { throw new Error('offline') }) as typeof fetch
    expect(await fetchPrices(null, now, down)).toBeNull()
  })
})
