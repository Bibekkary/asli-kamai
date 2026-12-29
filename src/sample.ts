import { addDays, localDateKey, resolveShiftBounds } from './calc.ts'
import type { AppData, Cost, Shift, Vehicle } from './types.ts'
import { defaultSettings } from './store.ts'

type Row = [offset: number, start: string, end: string, platforms: string[], payout: number, tips: number, km: number, fuel: number]

const ROWS: Row[] = [
  [-13, '11:00', '17:00', ['Swiggy'], 760, 30, 62, 150],
  [-12, '17:00', '22:30', ['Zomato'], 880, 60, 58, 140],
  [-11, '10:00', '15:00', ['Swiggy'], 610, 0, 52, 125],
  [-9, '17:30', '23:00', ['Zomato'], 900, 50, 60, 145],
  [-8, '11:30', '17:30', ['Swiggy'], 740, 20, 64, 155],
  [-7, '16:30', '22:30', ['Zomato'], 960, 70, 66, 160],
  [-6, '11:00', '16:30', ['Swiggy'], 760, 20, 58, 140],
  [-5, '17:00', '22:30', ['Zomato'], 860, 60, 60, 145],
  [-4, '10:30', '16:00', ['Swiggy'], 740, 30, 56, 135],
  [-2, '17:00', '23:00', ['Zomato'], 930, 80, 66, 160],
  [-1, '12:00', '17:00', ['Swiggy'], 700, 20, 52, 125],
  [0, '16:30', '22:00', ['Zomato'], 900, 60, 60, 145],
]

/** Clearly fictional sample fortnight. Never presented as the rider's own earnings. */
export function buildSampleData(lang: AppData['settings']['lang'], vehicle: Vehicle = 'petrol', now = new Date()): AppData {
  const today = localDateKey(now)
  const d = (n: number) => addDays(today, n)
  const stamp = now.toISOString()
  const hi = lang === 'hi'

  const shifts: Shift[] = ROWS.map(([offset, start, end, platforms, payout, tips, km, fuel]) => {
    const shift: Shift = {
      id: crypto.randomUUID(),
      ...resolveShiftBounds(d(offset), start, end),
      platforms,
      payout,
      tips,
      km,
      fuelMode: 'actual',
      fuelAmount: vehicle === 'ev' ? Math.round(km * 0.6) : fuel,
      vehicle,
      createdAt: stamp,
      updatedAt: stamp,
    }
    if (offset === 0) {
      shift.deduction = 50
      shift.deductionReason = hi ? 'ऑर्डर कैंसल' : 'Cancelled order'
      shift.deductionInPayout = false
    }
    if (offset === -1) {
      shift.deduction = 30
      shift.deductionReason = hi ? 'देर से डिलीवरी' : 'Late delivery'
      shift.deductionInPayout = true
    }
    return shift
  })

  // One-off costs keep the sample believable on any day of the month.
  const costs: Cost[] = [
    { id: crypto.randomUUID(), kind: 'maintenance', label: hi ? 'बाइक सर्विस (सैंपल)' : 'Sample service', amount: 180, recurring: false, date: d(-6) },
    { id: crypto.randomUUID(), kind: 'recharge', label: hi ? 'मोबाइल रिचार्ज (सैंपल)' : 'Sample recharge', amount: 99, recurring: false, date: d(-11) },
  ]

  return {
    version: 1,
    settings: {
      ...defaultSettings(),
      lang,
      onboardingDone: true,
      mileageKmPerL: 42,
      petrolPricePerL: 102,
      vehicle,
      lastPlatforms: ['Zomato'],
      lastFuelMode: 'actual',
      goalPeriod: 'day',
      goalAmount: 1000,
    },
    shifts,
    costs,
    sample: true,
    timerStartedAt: null,
  }
}
