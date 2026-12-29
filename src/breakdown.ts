import { energyRows } from './calc.ts'
import { energyLabel, t } from './i18n.ts'
import type { DaySummary, Lang, RangeSummary, Vehicle } from './types.ts'

export type Summary = DaySummary | RangeSummary

export interface Stop {
  kind: 'in' | 'fuel' | 'deduction' | 'other' | 'out'
  label: string
  amount: number
  /** Whole rupees for display, adjusted so the rows add up to the rounded take-home. */
  shown: number
  /** Where this step sits along the full earnings, 0–1. */
  from: number
  to: number
}

const shown = (n: number) => Math.round(Math.abs(n)) > 0

/** The route from earnings to take-home. Zero rows are left out. */
export function breakdown(s: Summary, lang: Lang, vehicle: Vehicle): Stop[] {
  const scale = Math.max(s.gross, s.gross - s.net, 1)
  const stops: Stop[] = []
  let at = 0
  const add = (kind: Stop['kind'], label: string, amount: number) => {
    if (!shown(amount)) return
    stops.push({ kind, label, amount, shown: 0, from: at / scale, to: (at + amount) / scale })
    at += amount
  }
  const cut = (kind: Stop['kind'], label: string, amount: number) => {
    if (!shown(amount)) return
    const end = Math.max(at, amount)
    stops.push({ kind, label, amount: -amount, shown: 0, from: (end - amount) / scale, to: end / scale })
    at -= amount
  }
  add('in', t(lang, 'fromPlatforms'), s.payout)
  add('in', t(lang, 'tips'), s.tips)
  cut('deduction', t(lang, 'deductions'), s.deducted)
  for (const row of energyRows(s, vehicle)) cut('fuel', energyLabel(lang, row.vehicle, row.estimated), row.amount)
  cut('other', t(lang, 'otherCosts'), s.other)
  const whole = (n: number) => Math.sign(n) * Math.round(Math.abs(n))
  const target = whole(s.net)
  for (const stop of stops) stop.shown = whole(stop.amount)
  let drift = target - stops.reduce((sum, stop) => sum + stop.shown, 0)
  const byError = [...stops].sort((a, b) => (b.amount - b.shown - (a.amount - a.shown)) * Math.sign(drift))
  for (const stop of byError) {
    if (drift === 0) break
    const step = Math.sign(drift)
    if (Math.sign(stop.shown + step) !== Math.sign(stop.amount)) continue
    stop.shown += step
    drift -= step
  }
  stops.push({ kind: 'out', label: t(lang, 'kept'), amount: s.net, shown: target, from: 0, to: Math.max(0, s.net) / scale })
  return stops
}

export function keptPercent(s: Pick<Summary, 'gross' | 'net'>): number | null {
  if (!(s.gross > 0) || s.net < 0) return null
  return Math.round((s.net / s.gross) * 100)
}
