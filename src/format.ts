import type { Lang } from './types.ts'

const locale = (lang: Lang) => (lang === 'hi' ? 'hi-IN' : 'en-IN')

/** Whole rupees, grouped the Indian way. Calculations keep paise. */
export function formatMoney(amount: number, lang: Lang, withSign = false): string {
  const rounded = Math.round(Math.abs(amount))
  const formatted = new Intl.NumberFormat(locale(lang), {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(rounded)
  if (rounded === 0) return formatted
  if (amount < 0) return `−${formatted}`
  if (withSign && amount > 0) return `+${formatted}`
  return formatted
}

/** Pump prices always show paise. */
export function formatPrice(amount: number, lang: Lang): string {
  return new Intl.NumberFormat(locale(lang), {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

export function formatHours(hours: number, lang: Lang): string {
  const total = Math.round(hours * 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  const [hu, mu] = lang === 'hi' ? ['घंटे', 'मिनट'] : ['hr', 'min']
  if (h === 0) return `${m} ${mu}`
  if (m === 0) return `${h} ${lang === 'hi' && h === 1 ? 'घंटा' : hu}`
  return `${h} ${hu} ${m} ${mu}`
}

function toDate(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

const EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const HI_DAYS = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार']
const HI_MONTHS = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']

/** Day before month, as written in India. */
export function formatDay(dateKey: string, lang: Lang): string {
  const d = toDate(dateKey)
  return `${d.getDate()} ${(lang === 'hi' ? HI_MONTHS : EN_MONTHS)[d.getMonth()]}`
}

export function formatDateLong(dateKey: string, lang: Lang): string {
  const d = toDate(dateKey)
  return `${(lang === 'hi' ? HI_DAYS : EN_DAYS)[d.getDay()]}, ${formatDay(dateKey, lang)}`
}

/** DD/MM/YYYY. */
export function formatDateNumeric(dateKey: string): string {
  const [y, m, d] = dateKey.split('-')
  return `${d}/${m}/${y}`
}

export function formatMonth(dateKey: string, lang: Lang): string {
  const d = toDate(dateKey)
  const month =
    lang === 'hi' ? HI_MONTHS[d.getMonth()] : new Intl.DateTimeFormat('en-IN', { month: 'long' }).format(d)
  return `${month} ${d.getFullYear()}`
}

function hindiDayPart(hour: number): string {
  if (hour < 4 || hour >= 20) return 'रात'
  if (hour < 12) return 'सुबह'
  if (hour < 16) return 'दोपहर'
  return 'शाम'
}

export function formatTime(iso: string, lang: Lang): string {
  const date = new Date(iso)
  const hour24 = date.getHours()
  const minute = String(date.getMinutes()).padStart(2, '0')
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  if (lang === 'hi') return `${hindiDayPart(hour24)} ${hour12}:${minute}`
  return `${hour12}:${minute} ${hour24 < 12 ? 'am' : 'pm'}`
}

export function formatClock(hhmm: string, lang: Lang): string {
  const [h, m] = hhmm.split(':').map(Number)
  return formatTime(new Date(2026, 0, 1, h ?? 0, m ?? 0).toISOString(), lang)
}

export function timeFromIso(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

export function todayKey(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function escapeHtml(value: string): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
