import { DEFAULT_PLATFORMS, LEGACY_COST_MONTH, validMonthKey } from './calc.ts'
import { cleanQuote } from './petrol.ts'
import type { AppData, Cost, CostPeriod, Settings } from './types.ts'

const DB_NAME = 'asli-kamai'
const STORE = 'kv'
const KEY = 'data'
const LS_KEY = 'asli-kamai-data'
const LS_NEWER = 'asli-kamai-ls-newer'

export function defaultSettings(): Settings {
  return {
    lang: 'en',
    theme: 'system',
    mileageKmPerL: null,
    petrolPricePerL: null,
    livePetrol: null,
    vehicle: 'petrol',
    evRangeKm: null,
    evChargeCost: null,
    platforms: [...DEFAULT_PLATFORMS],
    goalPeriod: null,
    goalAmount: null,
    onboardingDone: false,
    lastPlatforms: [],
    lastFuelMode: 'estimate',
  }
}

export function emptyData(): AppData {
  return {
    version: 1,
    settings: defaultSettings(),
    shifts: [],
    costs: [],
    sample: false,
    timerStartedAt: null,
  }
}

function isAppData(value: unknown): value is AppData {
  if (!value || typeof value !== 'object') return false
  const v = value as AppData
  return v.version === 1 && Array.isArray(v.shifts) && Array.isArray(v.costs) && !!v.settings
}

const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const optional = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const validTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(new Date(v).getTime())
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function normalizePeriods(raw: unknown, amount: number): CostPeriod[] {
  if (!Array.isArray(raw)) return [{ from: LEGACY_COST_MONTH, amount }]
  const periods = raw
    .filter((period): period is CostPeriod => !!period && typeof period === 'object' && validMonthKey((period as CostPeriod).from))
    .map((period) => ({ from: period.from, amount: Math.max(0, finite(period.amount)) }))
    .sort((a, b) => a.from.localeCompare(b.from))
  const merged: CostPeriod[] = []
  for (const period of periods) {
    if (merged.length && merged[merged.length - 1]!.from === period.from) merged[merged.length - 1] = period
    else merged.push(period)
  }
  return merged.length ? merged : [{ from: LEGACY_COST_MONTH, amount }]
}

function normalizeCost(cost: Cost): Cost {
  const amount = Math.max(0, finite(cost.amount))
  const label = typeof cost.label === 'string' ? cost.label : ''
  if (!cost.recurring) return { id: cost.id, kind: cost.kind, label, amount, recurring: false, date: cost.date }
  const periods = normalizePeriods(cost.periods, amount)
  const current = periods[periods.length - 1]?.amount ?? amount
  const until = validMonthKey(cost.until) ? cost.until : undefined
  return { id: cost.id, kind: cost.kind, label, amount: current, recurring: true, date: cost.date, periods, ...(until ? { until } : {}) }
}

/** Fills in fields added after v1 and drops entries that cannot be read. */
export function normalize(data: AppData): AppData {
  const base = defaultSettings()
  const s = { ...base, ...data.settings }
  const platforms = strings(s.platforms)
  return {
    version: 1,
    settings: {
      ...s,
      lang: s.lang === 'hi' ? 'hi' : 'en',
      theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system',
      platforms: platforms.length ? platforms : base.platforms,
      lastPlatforms: strings(s.lastPlatforms),
      mileageKmPerL: optional(s.mileageKmPerL),
      petrolPricePerL: optional(s.petrolPricePerL),
      evRangeKm: optional(s.evRangeKm),
      evChargeCost: optional(s.evChargeCost),
      goalAmount: optional(s.goalAmount),
      goalPeriod: s.goalPeriod === 'day' || s.goalPeriod === 'week' ? s.goalPeriod : null,
      vehicle: s.vehicle === 'ev' ? 'ev' : 'petrol',
      livePetrol: cleanQuote(s.livePetrol),
    },
    shifts: data.shifts
      .filter((x) => x && validTime(x.startedAt) && validTime(x.endedAt))
      .map((x) => ({
        ...x,
        platforms: strings(x.platforms),
        payout: finite(x.payout),
        tips: finite(x.tips),
        km: finite(x.km),
        fuelAmount: optional(x.fuelAmount),
        createdAt: validTime(x.createdAt) ? x.createdAt : x.startedAt,
        updatedAt: validTime(x.updatedAt) ? x.updatedAt : x.startedAt,
      })),
    costs: data.costs
      .filter((c) => c && typeof c.date === 'string')
      .map((c) => normalizeCost(c)),
    sample: Boolean(data.sample),
    timerStartedAt: validTime(data.timerStartedAt) ? data.timerStartedAt : null,
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onblocked = () => reject(new Error('blocked'))
    req.onerror = () => reject(req.error)
  })
}

async function idbGet(): Promise<AppData | null> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(KEY)
    req.onsuccess = () => {
      const value = req.result
      db.close()
      resolve(isAppData(value) ? normalize(value) : null)
    }
    req.onerror = () => reject(req.error)
  })
}

async function idbSet(data: AppData): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(data, KEY)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
  })
}

export async function loadData(): Promise<AppData> {
  try {
    const fromIdb = await idbGet()
    let newer = false
    try {
      newer = localStorage.getItem(LS_NEWER) === '1'
    } catch {
      // localStorage unavailable.
    }
    if (fromIdb && !newer) return fromIdb
  } catch {
    // Fall through to localStorage.
  }
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (isAppData(parsed)) return normalize(parsed)
    }
  } catch {
    // Ignore corrupt local copies.
  }
  return emptyData()
}

export async function saveData(data: AppData): Promise<void> {
  let saved = false
  try {
    await idbSet(data)
    saved = true
  } catch {
    // Keep a localStorage copy if IndexedDB is blocked.
  }
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data))
    // If IndexedDB holds an older copy, the newer localStorage copy must win on load.
    if (saved) localStorage.removeItem(LS_NEWER)
    else localStorage.setItem(LS_NEWER, '1')
  } catch {
    // Storage may be full; IndexedDB is the primary copy.
  }
}

export function parseBackup(raw: string): AppData | null {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isAppData(parsed)) return null
    const data = normalize(parsed)
    // A damaged backup must not quietly replace good data with fewer records.
    if (data.shifts.length !== parsed.shifts.length || data.costs.length !== parsed.costs.length) return null
    return data
  } catch {
    return null
  }
}
