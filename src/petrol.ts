import { localDateKey, parseDateKey, roundMoney } from './calc.ts'
import type { Lang, PetrolQuote, PriceSource } from './types.ts'

export const FUELRATE_URL = 'https://fuelrate.in/widget/data.json'
export const PPAC_URL = 'https://india-petroleum-api.vercel.app/v1/prices/latest'
const FUELRATE_BASE = 'https://fuelrate.in'
const PPAC_PAGE = 'https://ppac.gov.in/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-in-metro-cities-since-16-6-2017'

const CACHE_KEY = 'asli-kamai-petrol-prices'
export const AUTO_REFRESH_MS = 6 * 60 * 60 * 1000
export const MANUAL_REFRESH_MS = 15 * 60 * 1000

const METROS: Record<string, [string, string]> = {
  delhi: ['Delhi', 'Delhi'],
  mumbai: ['Mumbai', 'Maharashtra'],
  chennai: ['Chennai', 'Tamil Nadu'],
  kolkata: ['Kolkata', 'West Bengal'],
}

export interface PriceBook {
  fetchedAt: string
  quotes: PetrolQuote[]
  /** False when the wider city feed failed and only the four metros came back. */
  complete: boolean
}

type Obj = Record<string, unknown>

function obj(value: unknown): Obj | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null
}

function text(value: unknown, max = 80): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && localDateKey(parseDateKey(value)) === value
}

function validPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 40 && value <= 300
}

function sourceUrl(source: PriceSource, url: unknown): string {
  if (source === 'ppac') return PPAC_PAGE
  const raw = text(url, 200)
  const path = raw.startsWith(FUELRATE_BASE) ? raw.slice(FUELRATE_BASE.length) : raw
  return /^\/[a-z0-9\-/]*$/.test(path) && !path.startsWith('//') ? `${FUELRATE_BASE}${path}` : `${FUELRATE_BASE}/`
}

/** Rebuilds a quote from untrusted input (a feed, the cache, or a backup file). */
export function cleanQuote(value: unknown): PetrolQuote | null {
  const q = obj(value)
  if (!q) return null
  const slug = text(q.slug)
  const city = text(q.city)
  if (!/^[a-z0-9-]+$/.test(slug) || !city || !validPrice(q.price) || !validDate(q.asOf)) return null
  if (q.source !== 'ppac' && q.source !== 'fuelrate') return null
  return {
    slug,
    city,
    state: text(q.state),
    price: roundMoney(q.price),
    asOf: q.asOf,
    source: q.source,
    url: sourceUrl(q.source, q.url),
  }
}

export function ageInDays(asOf: string, today: string): number {
  return Math.round((parseDateKey(today).getTime() - parseDateKey(asOf).getTime()) / 86_400_000)
}

/** FuelRate asks that held readings older than 3 days be dropped. PPAC can lag over holidays. */
export function isOutdated(quote: PetrolQuote, today: string): boolean {
  return ageInDays(quote.asOf, today) > (quote.source === 'fuelrate' ? 3 : 7)
}

function usable(quote: PetrolQuote | null, today: string): quote is PetrolQuote {
  return quote != null && !isOutdated(quote, today) && ageInDays(quote.asOf, today) >= -1
}

export function parseFuelRate(payload: unknown, today: string): PetrolQuote[] {
  const root = obj(payload)
  const cities = obj(root?.cities)
  if (!cities) return []
  const unit = obj(root?.units)?.petrol
  if (unit !== undefined && unit !== '/L') return []
  const out: PetrolQuote[] = []
  for (const [slug, value] of Object.entries(cities)) {
    const city = obj(value)
    const petrol = obj(obj(city?.fuels)?.petrol)
    if (!city || !petrol || petrol.stale === true) continue
    const quote = cleanQuote({
      slug,
      city: city.name,
      state: city.state,
      price: petrol.price,
      asOf: petrol.as_of,
      source: 'fuelrate',
      url: petrol.url,
    })
    if (usable(quote, today)) out.push(quote)
  }
  return out
}

export function parsePpac(payload: unknown, today: string): PetrolQuote[] {
  const root = obj(payload)
  const data = obj(root?.data)
  const petrol = obj(data?.petrol)
  if (root?.success !== true || !data || !petrol) return []
  const out: PetrolQuote[] = []
  for (const [slug, [city, state]] of Object.entries(METROS)) {
    const quote = cleanQuote({ slug, city, state, price: petrol[slug], asOf: data.date, source: 'ppac' })
    if (usable(quote, today)) out.push(quote)
  }
  return out
}

/** The government table wins for the metros unless the wider feed has a newer reading. */
export function mergeQuotes(wide: PetrolQuote[], official: PetrolQuote[]): PetrolQuote[] {
  const bySlug = new Map(wide.map((q) => [q.slug, q]))
  for (const q of official) {
    const other = bySlug.get(q.slug)
    if (!other || q.asOf >= other.asOf) bySlug.set(q.slug, q)
  }
  return [...bySlug.values()]
}

async function getJson(url: string, fetcher: typeof fetch): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    // The whole price list is downloaded, so the rider's city is never sent.
    const res = await fetcher(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-cache',
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchPrices(
  previous: PriceBook | null,
  now = new Date(),
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<PriceBook | null> {
  const today = localDateKey(now)
  const [wideRaw, officialRaw] = await Promise.all([getJson(FUELRATE_URL, fetcher), getJson(PPAC_URL, fetcher)])
  const wide = parseFuelRate(wideRaw, today)
  const official = parsePpac(officialRaw, today)
  if (wide.length === 0 && official.length === 0) return null
  const base = wide.length > 0 ? wide : (previous?.quotes ?? []).filter((q) => usable(q, today))
  return { fetchedAt: now.toISOString(), quotes: mergeQuotes(base, official), complete: wide.length > 0 }
}

export function cacheAgeMs(book: PriceBook | null, now = Date.now()): number {
  if (!book) return Infinity
  const age = now - new Date(book.fetchedAt).getTime()
  return Number.isFinite(age) && age >= 0 ? age : Infinity
}

export function freshQuotes(book: PriceBook | null, today: string): PetrolQuote[] {
  return (book?.quotes ?? []).filter((q) => usable(q, today))
}

export function readPriceCache(): PriceBook | null {
  try {
    const raw = obj(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null'))
    if (!raw || typeof raw.fetchedAt !== 'string' || !Array.isArray(raw.quotes)) return null
    const quotes = raw.quotes.map(cleanQuote).filter((q): q is PetrolQuote => q != null)
    return { fetchedAt: raw.fetchedAt, quotes, complete: raw.complete === true }
  } catch {
    return null
  }
}

export function writePriceCache(book: PriceBook): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(book))
  } catch {
    // The in-memory copy still works for this session.
  }
}

/** Hindi name, then other spellings riders may search for. */
const CITY_NAMES: Record<string, [string, string?]> = {
  delhi: ['दिल्ली', 'new delhi नई दिल्ली'],
  mumbai: ['मुंबई', 'bombay बंबई'],
  kolkata: ['कोलकाता', 'calcutta कलकत्ता'],
  chennai: ['चेन्नई', 'madras'],
  bengaluru: ['बेंगलुरु', 'bangalore बैंगलोर बंगलौर'],
  hyderabad: ['हैदराबाद'],
  ahmedabad: ['अहमदाबाद', 'amdavad'],
  pune: ['पुणे', 'poona'],
  surat: ['सूरत'],
  jaipur: ['जयपुर'],
  lucknow: ['लखनऊ'],
  nagpur: ['नागपुर'],
  indore: ['इंदौर'],
  thane: ['ठाणे', 'थाने'],
  bhopal: ['भोपाल'],
  visakhapatnam: ['विशाखापत्तनम', 'vizag'],
  patna: ['पटना'],
  vadodara: ['वडोदरा', 'baroda बड़ौदा'],
  ghaziabad: ['गाज़ियाबाद'],
  ludhiana: ['लुधियाना'],
  agra: ['आगरा'],
  nashik: ['नासिक', 'nasik'],
  faridabad: ['फ़रीदाबाद'],
  meerut: ['मेरठ'],
  rajkot: ['राजकोट'],
  varanasi: ['वाराणसी', 'banaras benaras kashi बनारस'],
  srinagar: ['श्रीनगर'],
  aurangabad: ['औरंगाबाद', 'sambhajinagar'],
  dhanbad: ['धनबाद'],
  amritsar: ['अमृतसर'],
  prayagraj: ['प्रयागराज', 'allahabad इलाहाबाद'],
  ranchi: ['रांची', 'राँची'],
  coimbatore: ['कोयंबटूर'],
  jabalpur: ['जबलपुर'],
  gwalior: ['ग्वालियर'],
  vijayawada: ['विजयवाड़ा'],
  jodhpur: ['जोधपुर'],
  madurai: ['मदुरै'],
  raipur: ['रायपुर'],
  kota: ['कोटा'],
  guwahati: ['गुवाहाटी', 'gauhati'],
  chandigarh: ['चंडीगढ़'],
  mysore: ['मैसूर', 'mysore'],
  noida: ['नोएडा'],
  gurugram: ['गुरुग्राम', 'gurgaon गुड़गांव'],
  dehradun: ['देहरादून'],
  kochi: ['कोच्चि', 'cochin ernakulam'],
  trivandrum: ['तिरुवनंतपुरम', 'trivandrum'],
  bhubaneswar: ['भुवनेश्वर'],
  panjim: ['पणजी', 'panjim goa गोवा'],
  kanpur: ['कानपुर'],
  howrah: ['हावड़ा'],
  solapur: ['सोलापुर'],
  aligarh: ['अलीगढ़'],
  bareilly: ['बरेली'],
  jalandhar: ['जालंधर'],
  moradabad: ['मुरादाबाद'],
  salem: ['सेलम'],
  warangal: ['वारंगल'],
  cuttack: ['कटक'],
  amravati: ['अमरावती'],
  bhavnagar: ['भावनगर'],
  bikaner: ['बीकानेर'],
  bokaro: ['बोकारो'],
  jammu: ['जम्मू'],
  jamnagar: ['जामनगर'],
  kolhapur: ['कोल्हापुर'],
  kozhikode: ['कोझिकोड', 'calicut'],
  nanded: ['नांदेड़'],
  agartala: ['अगरतला'],
  ajmer: ['अजमेर'],
  belagavi: ['बेलगावी', 'belgaum'],
  gaya: ['गया'],
  tirunelveli: ['तिरुनेलवेली'],
  udaipur: ['उदयपुर'],
  ujjain: ['उज्जैन'],
  vellore: ['वेल्लोर'],
  bhagalpur: ['भागलपुर'],
  bhilwara: ['भीलवाड़ा'],
  kollam: ['कोल्लम'],
  muzaffarpur: ['मुज़फ़्फ़रपुर'],
  patiala: ['पटियाला'],
  rohtak: ['रोहतक'],
  shillong: ['शिलांग'],
  begusarai: ['बेगूसराय'],
  dewas: ['देवास'],
  hisar: ['हिसार'],
  imphal: ['इंफाल'],
  junagadh: ['जूनागढ़'],
  karnal: ['करनाल'],
  khammam: ['खम्मम'],
  nizamabad: ['निज़ामाबाद'],
  panipat: ['पानीपत'],
  puducherry: ['पुडुचेरी', 'pondicherry'],
  ratlam: ['रतलाम'],
  dibrugarh: ['डिब्रूगढ़'],
  shimla: ['शिमला'],
  dimapur: ['दीमापुर'],
  gangtok: ['गंगटोक'],
  itanagar: ['ईटानगर'],
  amaravati: ['अमरावती'],
  gandhinagar: ['गांधीनगर'],
  aizawl: ['आइज़ोल'],
  kohima: ['कोहिमा'],
  daman: ['दमन'],
  leh: ['लेह'],
  'port-blair': ['पोर्ट ब्लेयर', 'sri vijaya puram'],
}

export function cityName(quote: Pick<PetrolQuote, 'slug' | 'city'>, lang: Lang): string {
  return (lang === 'hi' && CITY_NAMES[quote.slug]?.[0]) || quote.city
}

const STATE_NAMES: Record<string, string> = {
  'Andaman and Nicobar Islands': 'अंडमान और निकोबार द्वीपसमूह',
  'Andhra Pradesh': 'आंध्र प्रदेश',
  'Arunachal Pradesh': 'अरुणाचल प्रदेश',
  'Assam': 'असम',
  'Bihar': 'बिहार',
  'Chandigarh': 'चंडीगढ़',
  'Chhattisgarh': 'छत्तीसगढ़',
  'Dadra and Nagar Haveli and Daman and Diu': 'दादरा और नगर हवेली और दमन और दीव',
  'Delhi': 'दिल्ली',
  'Goa': 'गोवा',
  'Gujarat': 'गुजरात',
  'Haryana': 'हरियाणा',
  'Himachal Pradesh': 'हिमाचल प्रदेश',
  'Jammu and Kashmir': 'जम्मू और कश्मीर',
  'Jharkhand': 'झारखंड',
  'Karnataka': 'कर्नाटक',
  'Kerala': 'केरल',
  'Ladakh': 'लद्दाख',
  'Madhya Pradesh': 'मध्य प्रदेश',
  'Maharashtra': 'महाराष्ट्र',
  'Manipur': 'मणिपुर',
  'Meghalaya': 'मेघालय',
  'Mizoram': 'मिज़ोरम',
  'Nagaland': 'नागालैंड',
  'Odisha': 'ओडिशा',
  'Puducherry': 'पुडुचेरी',
  'Punjab': 'पंजाब',
  'Rajasthan': 'राजस्थान',
  'Sikkim': 'सिक्किम',
  'Tamil Nadu': 'तमिलनाडु',
  'Telangana': 'तेलंगाना',
  'Tripura': 'त्रिपुरा',
  'Uttar Pradesh': 'उत्तर प्रदेश',
  'Uttarakhand': 'उत्तराखंड',
  'West Bengal': 'पश्चिम बंगाल',
}

export function stateName(state: string, lang: Lang): string {
  return (lang === 'hi' && STATE_NAMES[state]) || state
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/\u093c/g, '').normalize('NFC').toLowerCase().trim()
}

const COLLATORS: Record<Lang, Intl.Collator> = {
  en: new Intl.Collator('en', { sensitivity: 'base' }),
  hi: new Intl.Collator('hi', { sensitivity: 'base' }),
}

/** Matching cities in alphabetical order of the name shown in `lang`. */
export function searchCities(quotes: PetrolQuote[], query: string, lang: Lang = 'en'): PetrolQuote[] {
  const q = fold(query)
  const { compare } = COLLATORS[lang]
  return quotes
    .filter((c) => {
      if (!q) return true
      const names = CITY_NAMES[c.slug] ?? []
      return fold([c.city, c.state, STATE_NAMES[c.state] ?? '', c.slug, ...names].join(' ')).includes(q)
    })
    .sort((a, b) => compare(cityName(a, lang), cityName(b, lang)) || compare(stateName(a.state, lang), stateName(b.state, lang)))
}
