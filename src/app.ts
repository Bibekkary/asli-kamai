import { breakdown, keptPercent, type Summary } from './breakdown.ts'
import {
  currentRate,
  daySummary,
  daysInMonth,
  fuelForShift,
  goalProgress,
  hourlyRate,
  localDateKey,
  lockEstimateRates,
  meaningfulRates,
  changeMonthlyCost,
  correctMonthlyCost,
  monthKey,
  monthlyCostActive,
  pad2,
  platformRates,
  recurringNotYetCounted,
  rangeSummary,
  roundMoney,
  shiftDeduction,
  shiftDirectNet,
  shiftDurationHours,
  slotRates,
  startOfWeekMonday,
  stopMonthlyCost,
  vehicleOf,
  withMonthlyStart,
  weeklyInsight,
  type GoalProgress,
} from './calc.ts'
import {
  blankDraft,
  draftLockedRate,
  draftRate,
  draftToShift,
  editDraft,
  newDraft,
  num,
  previewShift,
  setClock,
  setHours,
  validateDraft,
  type Draft,
  type DraftError,
  type PrefillKey,
} from './draft.ts'
import { downloadBackup, downloadCsv, shareWeeklySummary } from './export.ts'
import {
  escapeHtml as esc,
  formatClock,
  formatDateLong,
  formatDateNumeric,
  formatDay,
  formatHours,
  formatMoney,
  formatMonth,
  formatPrice,
  formatTime,
  todayKey,
} from './format.ts'
import { kindLabel, slotHint, slotLabel, t, type Msg } from './i18n.ts'
import { icon, mark, type IconName } from './icons.ts'
import {
  AUTO_REFRESH_MS,
  MANUAL_REFRESH_MS,
  cacheAgeMs,
  cityName,
  fetchPrices,
  freshQuotes,
  isOutdated,
  readPriceCache,
  searchCities,
  stateName,
  writePriceCache,
  type PriceBook,
} from './petrol.ts'
import { buildSampleData } from './sample.ts'
import { emptyData, loadData, parseBackup, saveData } from './store.ts'
import type { AppData, Cost, CostKind, EstimateRate, GroupRate, PetrolQuote, Shift, ThemePref, TimeSlot, Vehicle } from './types.ts'

type Route = 'home' | 'log' | 'insights' | 'more' | 'history'
type MoneyField = 'payout' | 'tips' | 'km' | 'fuel' | 'deduction'

interface PadState {
  field: string
  value: string
  /** The first key replaces a value that was already there. */
  fresh: boolean
}

const COST_KINDS: CostKind[] = ['emi', 'maintenance', 'recharge', 'evPlan', 'fine', 'other']

let data: AppData = emptyData()
let route: Route = 'home'
let span: 'week' | 'month' = 'week'
let historyMonth = ''
let logReturn: Route = 'home'
let step = 0
let onboardEmi = ''
let draft: Draft = blankDraft(todayKey())
let fromTimer = false
let expanded = false
let formError: DraftError | null = null
let addingPlatform = false
let newPlatformName = ''
let pad: PadState | null = null
let toast: { message: string; undo?: () => void } | null = null
let toastTimer = 0
let costDraft = blankCost()
let costEditId: string | null = null
let costChange: { id: string; amount: number } | null = null
let pendingRestore: AppData | null = null
let confirmSample = false
let prices: PriceBook | null = null
let priceLoading = false
let priceFailed = false
let priceChecked = false
let priceRequest: Promise<boolean> | null = null
let cityPicker: { query: string } | null = null

function blankCost(): { kind: CostKind; amount: string; date: string; recurring: boolean } {
  return { kind: 'emi', amount: '', date: todayKey(), recurring: true }
}

const lang = () => data.settings.lang
const tx = (key: Msg, vars?: Record<string, string | number>) => t(lang(), key, vars)
const money = (n: number, sign = false) => formatMoney(n, lang(), sign)
const price = (n: number) => formatPrice(n, lang())
const hrs = (n: number) => formatHours(n, lang())
const persist = () => saveData(data)

function applyChrome(): void {
  const pref = data.settings.theme
  const theme = pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref
  document.documentElement.dataset.theme = theme
  document.documentElement.lang = lang()
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0C1512' : '#F3F5F2')
}

function showToast(message: string, undo?: () => void): void {
  toast = { message, undo }
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toast = null
    document.querySelector('.toast')?.remove()
  }, undo ? 7000 : 3000)
}

/* ---------- small building blocks ---------- */

function seg(act: string, key: string, value: string, options: [string, string][], label: string, cls = ''): string {
  return `<div class="seg ${cls}" role="group" aria-label="${esc(label)}">${options
    .map(([v, text]) => `<button type="button" data-act="${act}" data-${key}="${v}" aria-pressed="${v === value}">${text}</button>`)
    .join('')}</div>`
}

function prefillTag(key: PrefillKey): string {
  if (key === 'hours' && fromTimer) return `<span class="tag">${icon('timer', 13)}${tx('fromTimer')}</span>`
  return draft.prefilled.includes(key) ? `<span class="tag">${icon('repeat', 13)}${tx('fromLast')}</span>` : ''
}

function amountField(field: string, label: string, value: string | number | null, opts: { unit?: string; suffix?: string; cls?: string; head?: string; tag?: string; hint?: string } = {}): string {
  const shown = value == null || value === '' ? '' : String(value)
  const unit = opts.unit ?? '₹'
  const filled = opts.tag ? ' prefilled' : ''
  return `<div class="field">
    <div class="field-head"><span class="label" id="l-${field}">${label}</span>${opts.head ?? ''}</div>
    <button type="button" class="amount ${shown ? '' : 'blank'}${filled} ${opts.cls ?? ''}" data-pad="${field}" aria-labelledby="l-${field} v-${field}">
      <span id="v-${field}">${unit ? `<span class="unit">${unit}</span>` : ''}${!shown && opts.hint ? `<span class="hint">${opts.hint}</span>` : esc(shown || '0')}</span>${opts.tag ?? ''}${opts.suffix ? `<small>${opts.suffix}</small>` : ''}
    </button></div>`
}

function pickerField(type: 'date' | 'time', field: string, label: string, value: string): string {
  const shown = !value ? tx('setTime') : type === 'date' ? `${formatDateNumeric(value)}` : formatClock(value, lang())
  return `<div class="field"><label class="label" for="f-${field}">${label}</label>
    <div class="picker-field ${value ? '' : 'blank'}"><span aria-hidden="true">${shown}</span>${icon(type === 'date' ? 'calendar' : 'timer', 20)}
    <input id="f-${field}" type="${type}" value="${esc(value)}" data-field="${field}"></div></div>`
}

/* ---------- live petrol ---------- */

function sourceLink(q: PetrolQuote): string {
  const name = q.source === 'ppac' ? tx('livePpac') : 'fuelrate.in'
  return `${tx('liveSource')} <a href="${esc(q.url)}" target="_blank" rel="noopener noreferrer">${name}</a>`
}

const quoteMeta = (q: PetrolQuote) => `<p class="note">${formatDay(q.asOf, lang())} · ${sourceLink(q)}</p>`

function quoteTitle(q: PetrolQuote): string {
  const old = isOutdated(q, todayKey())
  return `<span class="live-tag${old ? ' old' : ''}">${tx(old ? 'liveOld' : 'liveTitle')}</span>`
}

function renderLiveCard(): string {
  const q = data.settings.livePetrol
  if (!q) {
    return `<div class="live-card"><button type="button" class="btn wide" data-act="open-cities">${icon('pump', 20)}${tx('liveGet')}</button><p class="note">${tx('livePrivacy')}</p></div>`
  }
  return `<div class="live-card" aria-live="polite">
    ${quoteTitle(q)}
    <div class="live-main"><strong>${esc(cityName(q, lang()))}</strong><span><b>${price(q.price)}</b> <small>${tx('petrolHint')}</small></span></div>
    ${quoteMeta(q)}
    ${isOutdated(q, todayKey()) ? `<p class="note warn">${tx('liveOldNote')}</p>` : ''}
    ${priceFailed ? `<p class="note warn">${tx('liveFailedKept')}</p>` : priceChecked && !priceLoading ? `<p class="note">${tx('liveUpdated')}</p>` : ''}
    <div class="row">
      <button type="button" class="btn" data-act="refresh-price" ${priceLoading ? 'disabled' : ''}>${tx(priceLoading ? 'liveLoading' : 'liveRefresh')}</button>
      <button type="button" class="btn" data-act="open-cities">${tx('liveChangeCity')}</button>
    </div>
    <button type="button" class="link" data-act="stop-live">${tx('liveStop')}</button>
  </div>`
}

function cityRows(): string {
  const rows = searchCities(freshQuotes(prices, todayKey()), cityPicker?.query ?? '', lang())
  if (!rows.length) return `<p class="note">${tx('noCity')}</p>`
  const chosen = data.settings.livePetrol?.slug
  return rows
    .map((q) => `<button type="button" class="city" data-act="pick-city" data-slug="${esc(q.slug)}" aria-pressed="${q.slug === chosen}">
      <span><strong>${esc(cityName(q, lang()))}</strong><small>${esc(stateName(q.state, lang()))} · ${formatDay(q.asOf, lang())}</small></span><b>${price(q.price)}</b></button>`)
    .join('')
}

function renderCityPicker(): string {
  if (!cityPicker) return ''
  const quotes = freshQuotes(prices, todayKey())
  let body: string
  if (!quotes.length) {
    body = priceLoading
      ? `<p class="picker-state" role="status">${tx('liveLoading')}</p>`
      : `<div class="picker-state" role="alert"><p>${tx('liveFailed')}</p><button type="button" class="btn primary" data-act="retry-prices">${tx('retry')}</button></div>`
  } else {
    const sources = [
      quotes.some((q) => q.source === 'fuelrate') ? '<a href="https://fuelrate.in/" target="_blank" rel="noopener noreferrer">fuelrate.in</a>' : '',
      quotes.some((q) => q.source === 'ppac') ? tx('livePpac') : '',
    ].filter(Boolean).join(' · ')
    body = `<input id="city-search" class="input" type="search" autocomplete="off" data-field="citySearch" value="${esc(cityPicker.query)}" placeholder="${tx('searchCity')}" aria-label="${tx('searchCity')}">
      ${prices && !prices.complete ? `<p class="note warn">${tx('livePartial')}</p>` : ''}
      ${priceFailed ? `<p class="note warn">${tx('liveFailedKept')}</p>` : ''}
      <div id="city-list" class="city-list">${cityRows()}</div>
      <p class="note">${tx('petrolHint')} · ${tx('liveSource')} ${sources}</p>`
  }
  return `<div class="overlay" data-act="close-cities"><div class="sheet cities" data-stop role="dialog" aria-modal="true" aria-labelledby="cities-title">
    <div class="sheet-head"><h2 id="cities-title">${tx('pickCity')}</h2><button type="button" class="icon-btn" data-act="close-cities" aria-label="${tx('close')}">${icon('close')}</button></div>${body}</div></div>`
}

/** Every change to estimate inputs goes through here so saved shifts keep their numbers. */
async function changeRates(apply: () => void): Promise<void> {
  data.shifts = lockEstimateRates(data.shifts, data.settings)
  apply()
  await persist()
}

function applyQuote(q: PetrolQuote): Promise<void> {
  return changeRates(() => {
    data.settings.livePetrol = q
    data.settings.petrolPricePerL = q.price
  })
}

function loadPrices(maxAge: number): Promise<boolean> {
  if (priceRequest) return priceRequest
  if (prices?.complete && cacheAgeMs(prices) < maxAge && freshQuotes(prices, todayKey()).length) {
    priceFailed = false
    return Promise.resolve(true)
  }
  priceLoading = true
  priceFailed = false
  priceRequest = (async () => {
    const book = await fetchPrices(prices)
    if (book) {
      prices = book
      writePriceCache(book)
    }
    const live = data.settings.livePetrol
    let ok = book != null
    if (book && live) {
      const next = book.quotes.find((q) => q.slug === live.slug)
      if (next && next.asOf >= live.asOf) await applyQuote(next)
      else if (!next) ok = false
    }
    priceFailed = !ok
    priceLoading = false
    priceRequest = null
    return ok
  })()
  return priceRequest
}

/** Re-render after a background fetch without disturbing someone who is typing. */
function renderAfterFetch(): void {
  const active = document.activeElement as HTMLElement | null
  const list = document.querySelector('#city-list')
  if (active?.id === 'city-search' && list) {
    list.innerHTML = cityRows()
    return
  }
  if (!cityPicker && (pad || (active && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)))) return
  render()
}

function autoRefreshPrice(): void {
  if (!data.settings.livePetrol || !navigator.onLine) return
  if (prices?.complete && cacheAgeMs(prices) < AUTO_REFRESH_MS) return
  void loadPrices(AUTO_REFRESH_MS).then(renderAfterFetch)
}

/* ---------- bike ---------- */

const vehicleSwitch = (act: string, value: Vehicle) =>
  seg(act, 'vehicle', value, [['petrol', tx('bikePetrol')], ['ev', tx('bikeEv')]], tx('bikeType'))

function vehicleFields(vehicle: Vehicle): string {
  const s = data.settings
  if (vehicle === 'ev') {
    const rate = currentRate('ev', s)
    return amountField('evRange', tx('evRange'), s.evRangeKm, { unit: '', suffix: tx('kmShort') }) +
      amountField('evCost', tx('evChargeCost'), s.evChargeCost) +
      (rate ? `<p class="per-km">${tx('evPerKm', { amount: price(roundMoney(rate.pricePerUnit / rate.kmPerUnit)) })}</p>` : '') +
      `<p class="note">${tx('evHelp')}</p>`
  }
  return amountField('mileage', tx('mileage'), s.mileageKmPerL, { unit: '', suffix: tx('mileageHint') }) +
    (s.livePetrol ? '' : amountField('petrol', tx('petrolPrice'), s.petrolPricePerL?.toFixed(2) ?? null, { suffix: tx('petrolHint') })) +
    renderLiveCard()
}

function rateText(vehicle: Vehicle, r: EstimateRate): string {
  return vehicle === 'ev'
    ? tx('rateEv', { km: r.kmPerUnit, price: money(r.pricePerUnit) })
    : tx('ratePetrol', { km: r.kmPerUnit, price: price(r.pricePerUnit) })
}

/* ---------- shared summary ---------- */

function hero(s: Summary, kicker: string, when = '', extra = ''): string {
  const pct = keptPercent(s)
  const costs = breakdown(s, lang(), data.settings.vehicle).filter((x) => x.amount < 0 && x.kind !== 'out')
  const strip = pct == null
    ? (s.net < 0 ? `<p class="hero-note">${tx('overspent')}</p>` : '')
    : `<div class="strip" aria-hidden="true"><span class="k-out" style="flex:${s.net}"></span>${costs.map((c) => `<span class="k-${c.kind}" style="flex:${-c.amount}"></span>`).join('')}</div>
       <p class="hero-note">${tx('keptShare', { pct })}</p>`
  return `<section class="hero">
    <p class="kicker"><span>${kicker}</span>${when ? `<span>${when}</span>` : ''}</p>
    <p class="hero-amount${money(s.net).length > 7 ? ' long' : ''}">${money(s.net)}</p>
    <p class="hero-rate">${s.hourly == null ? `<small>${tx('noHourly')}</small>` : `<b>${money(s.hourly)}</b> ${tx('perHour')}`}</p>
    ${strip}${extra}
  </section>`
}

function routeView(s: Summary): string {
  const stops = breakdown(s, lang(), data.settings.vehicle)
  return `<section class="block"><h2>${tx('breakdown')}</h2>
    <ol class="route">${stops
      .map((x) => `<li class="stop s-${x.kind}">
        <span class="stop-label">${x.label}</span>
        <span class="stop-amt${x.kind === 'out' && x.amount < 0 ? ' neg' : ''}">${money(x.shown, x.kind !== 'out')}</span>
      </li>`)
      .join('')}</ol>
    ${Math.round(s.deductedInPayout) > 0 ? `<p class="note">${tx('deductionInfo', { amount: money(s.deductedInPayout) })}</p>` : ''}
    ${s.petrolEstimated ? `<p class="note">${tx('estimateNote')}</p>` : ''}
    ${s.evEstimated ? `<p class="note">${tx('evEstimateNote')}</p>` : ''}
    ${s.recurring > 0 ? `<p class="note">${tx('recurringNote')}</p>` : ''}
    ${'date' in s && monthKey(s.date) === monthKey(todayKey()) && recurringNotYetCounted(s.date, data.costs) > 0 ? `<p class="note">${tx('recurringLeft', { amount: money(recurringNotYetCounted(s.date, data.costs)) })}</p>` : ''}
    ${!('date' in s) && span === 'month' && recurringNotYetCounted(todayKey(), data.costs) > 0 ? `<p class="note">${tx('recurringLeft', { amount: money(recurringNotYetCounted(todayKey(), data.costs)) })}</p>` : ''}
  </section>`
}

function sampleBanner(): string {
  return data.sample
    ? `<div class="banner"><span>${tx('sampleBanner')}</span><button type="button" data-act="clear-sample">${tx('clearSample')}</button></div>`
    : ''
}

const disclaimer = () => `<p class="disclaimer">${tx('disclaimer')}</p>`

/* ---------- onboarding ---------- */

function exampleSummary(): Summary {
  const s: Shift = { id: 'x', startedAt: new Date(2026, 0, 5, 12).toISOString(), endedAt: new Date(2026, 0, 5, 18).toISOString(), platforms: [], payout: 900, tips: 0, km: 0, fuelMode: 'actual', fuelAmount: 180, createdAt: '', updatedAt: '' }
  return daySummary('2026-01-05', [s], [{ id: 'c', kind: 'other', label: '', amount: 60, recurring: false, date: '2026-01-05' }], data.settings)
}

function renderOnboarding(): string {
  const langSeg = seg('lang', 'lang', lang(), [['en', 'English'], ['hi', 'हिंदी']], tx('language'))
  let body = ''
  if (step === 0) {
    const ex = exampleSummary()
    body = `${langSeg}<h1>${tx('onb1Title')}</h1><p class="lede">${tx('onb1Body')}</p>${hero(ex, tx('onbExample'), '', `<p class="hero-math">${tx('onbExampleMath', { payout: money(ex.payout), costs: money(ex.gross - ex.net) })}</p>`)}`
  } else if (step === 1) {
    body = `<h1>${tx('onb2Title')}</h1><p class="lede">${tx('onb2Body')}</p><div class="field">${vehicleSwitch('set-vehicle', data.settings.vehicle)}</div>${vehicleFields(data.settings.vehicle)}`
  } else if (step === 2) {
    body = `<h1>${tx('onb3Title')}</h1><p class="lede">${tx('onb3Body')}</p>${amountField('onboardEmi', tx('emi'), onboardEmi)}<p class="note">${tx('recurringNote')}</p><p class="note">${tx('recurringHistory')}</p>`
  } else {
    body = `<h1>${tx('onb4Title')}</h1><p class="lede">${tx('onb4Body')}</p>${amountField('goal', tx('goal'), data.settings.goalAmount)}`
  }
  return `<div class="onboard">
    <header class="onb-top">
      ${step > 0 ? `<button type="button" class="icon-btn" data-act="onb-back" aria-label="${tx('back')}">${icon('back')}</button>` : `<span class="brand">${mark()}${tx('appName')}</span>`}
      <div class="steps" aria-hidden="true">${[0, 1, 2, 3].map((i) => `<span class="${i <= step ? 'on' : ''}"></span>`).join('')}</div>
      <button type="button" class="link" data-act="onb-skip">${tx('skip')}</button>
    </header>
    <main class="onb-body">${body}</main>
    <footer class="onb-foot"><button type="button" class="btn primary wide" data-act="onb-next">${tx(step === 3 ? 'startUsing' : 'next')}</button></footer>
  </div>`
}

/* ---------- home ---------- */

function goalView(today: string, dayNet: number): string {
  const { goalAmount, goalPeriod } = data.settings
  if (!goalAmount || !goalPeriod) return ''
  const week = goalPeriod === 'week'
  const earned = week ? rangeSummary(startOfWeekMonday(today), today, data.shifts, data.costs, data.settings).net : dayNet
  const g: GoalProgress | null = goalProgress(earned, goalAmount)
  if (!g) return ''
  const label = tx(week ? 'goalWeek' : 'goalDay')
  return `<div class="goal">
    <div class="goal-top"><span>${g.reached ? `${icon('check', 16)}${tx('goalReached')}` : label}</span><span>${tx('goalOf', { earned: money(Math.max(0, g.earned)), goal: money(g.goal) })}</span></div>
    <div class="bar" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(g.ratio * 100)}"><span style="width:${Math.round(g.ratio * 100)}%"></span></div>
  </div>`
}

function shiftRow(s: Shift): string {
  const fuel = fuelForShift(s, data.settings)
  const net = shiftDirectNet(s, data.settings)
  const d = shiftDeduction(s)
  const bits = [
    s.timeApprox ? '' : `${formatTime(s.startedAt, lang())} – ${formatTime(s.endedAt, lang())}`,
    hrs(shiftDurationHours(s.startedAt, s.endedAt)),
    vehicleOf(s) === 'ev' ? tx('bikeEv') : '',
    !s.timeApprox && localDateKey(s.endedAt) !== localDateKey(s.startedAt) ? tx('pastMidnight') : '',
    fuel.estimated && fuel.amount > 0 ? tx('estimated') : '',
  ].filter(Boolean)
  const cut = d.subtracted + d.alreadyInPayout
  return `<button type="button" class="shift" data-act="edit-shift" data-id="${esc(s.id)}">
    <span class="shift-main"><strong>${esc(s.platforms.join(' + '))}</strong><small>${bits.join(' · ')}</small>
    ${cut > 0 ? `<small>${tx('deduction')}: ${money(cut)}${s.deductionReason ? ` (${esc(s.deductionReason)})` : ''}</small>` : ''}
    ${s.note ? `<small class="shift-note">${esc(s.note)}</small>` : ''}</span>
    <b class="${net < 0 ? 'neg' : ''}">${money(net)}</b>${icon('right', 18)}</button>`
}

function insightView(): string {
  const ins = weeklyInsight(todayKey(), data.shifts, data.costs, data.settings)
  if (!ins) return ''
  const range = `${formatDay(ins.from, lang())} – ${formatDay(ins.to, lang())}`
  let text: string
  let basis: string
  if (ins.kind === 'trend') {
    const a = ins.current.hourly ?? 0
    const b = ins.previous.hourly ?? 0
    text = tx(ins.close ? 'insightFlat' : a > b ? 'insightUp' : 'insightDown', { ra: money(a), rb: money(b) })
    basis = tx('insightTrendBasis', { na: ins.current.shiftCount, ha: hrs(ins.current.hours), nb: ins.previous.shiftCount, hb: hrs(ins.previous.hours), range })
  } else {
    const name = (g: GroupRate) => (ins.kind === 'slot' ? tx(`${g.key as TimeSlot}Shifts`) : g.key)
    text = tx(ins.kind === 'slot' ? (ins.close ? 'insightSlotClose' : 'insightSlotMore') : ins.close ? 'insightClose' : 'insightMore', { a: name(ins.best), b: name(ins.other), ra: money(ins.best.hourly ?? 0), rb: money(ins.other.hourly ?? 0) })
    text = text.charAt(0).toUpperCase() + text.slice(1)
    basis = tx('insightBasis', { a: name(ins.best), b: name(ins.other), na: ins.best.shifts, ha: hrs(ins.best.hours), nb: ins.other.shifts, hb: hrs(ins.other.hours), range })
  }
  return `<section class="insight"><h2>${icon('route', 18)}${tx('insightTitle')}</h2><p>${esc(text)}</p><p class="note">${esc(basis)}</p></section>`
}

function timerElapsed(): string {
  return data.timerStartedAt ? hrs(shiftDurationHours(data.timerStartedAt, new Date().toISOString())) : ''
}

function renderHome(): string {
  const today = todayKey()
  const day = daySummary(today, data.shifts, data.costs, data.settings)
  const hasAny = data.shifts.length > 0 || data.costs.length > 0
  const active = day.shiftCount > 0 || day.oneOff > 0
  const timer = data.timerStartedAt
    ? `<div class="timer-bar">${icon('timer')}<div><small>${tx('runningShift')}</small><b id="elapsed">${timerElapsed()}</b></div><button type="button" class="btn" data-act="stop-timer">${tx('stopAndLog')}</button></div>`
    : ''
  const startTimer = data.timerStartedAt ? '' : `<button type="button" class="btn wide" data-act="start-timer">${icon('timer', 20)}${tx('startTimer')}</button>`

  if (!hasAny) {
    return `${sampleBanner()}${timer}<div class="empty">${mark(56)}<h1>${tx('firstRunTitle')}</h1><p>${tx('firstRunBody')}</p>
      <div class="stack"><button type="button" class="btn primary wide" data-act="new-shift">${icon('plus', 20)}${tx('logShift')}</button>${startTimer}
      <button type="button" class="link" data-act="load-sample">${tx('trySample')}</button></div></div>${disclaimer()}`
  }
  const shifts = data.shifts.filter((s) => localDateKey(s.startedAt) === today).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return `${sampleBanner()}${timer}
    ${active ? hero(day, tx('todayKept'), formatDateLong(today, lang())) : `<div class="empty compact"><h1>${tx('noShiftToday')}</h1><p>${tx('noShiftTodayBody')}</p></div>`}
    ${goalView(today, day.net)}
    ${active ? routeView(day) : ''}
    ${!active && day.recurring > 0 ? `<p class="note">${tx('restDayCost', { amount: money(day.recurring) })}</p>` : ''}
    ${shifts.length ? `<section class="block"><h2>${tx('shiftsToday')}</h2><div class="list">${shifts.map(shiftRow).join('')}</div></section>` : ''}
    ${data.shifts.length ? `<button type="button" class="btn wide past-link" data-act="go" data-route="history">${icon('calendar', 20)}${tx('pastShifts')}</button>` : ''}
    ${insightView()}
    <div class="block">${startTimer}</div>${disclaimer()}`
}

/* ---------- log ---------- */

function openLog(next: Draft, timer = false): void {
  draft = next
  fromTimer = timer
  formError = null
  addingPlatform = false
  expanded = false
  route = 'log'
  scrollTop = true
}

function unfill(key: PrefillKey): void {
  draft.prefilled = draft.prefilled.filter((k) => k !== key)
  if (key === 'hours') fromTimer = false
}

function fuelField(): string {
  const ev = draft.vehicle === 'ev'
  const label = tx(ev ? 'evHow' : 'fuelHow')
  const head = seg('fuel-mode', 'mode', draft.fuelMode, [['actual', tx('fuelActual')], ['estimate', tx('fuelEstimateMode')]], label, 'mini')
  const estimate = draft.fuelMode === 'estimate'
  const key: PrefillKey = estimate ? 'km' : 'fuel'
  const tag = prefillTag(key)
  let body: string
  if (!estimate) {
    body = amountField('fuel', label, draft.fuelAmount, { head, tag })
  } else {
    const rate = draftRate(draft, data.settings)
    if (!rate) {
      return `<div class="field" id="fuel-block"><div class="field-head"><span class="label">${label}</span>${head}</div>
        <div class="setup"><p>${tx(ev ? 'needEv' : 'needMileage')}</p>${vehicleFields(draft.vehicle)}</div></div>`
    }
    const f = fuelForShift({ fuelMode: 'estimate', fuelAmount: null, km: num(draft.km), vehicle: draft.vehicle, estimateRate: rate }, data.settings)
    body = amountField('km', label, draft.km, { head, unit: '', suffix: f.amount > 0 ? `${tx('kmShort')} · <b>${tx('estimateIs', { amount: money(f.amount) })}</b>` : tx('kmShort') })
    const locked = draftLockedRate(draft)
    const now = currentRate(draft.vehicle, data.settings)
    const differs = locked && now && (locked.kmPerUnit !== now.kmPerUnit || locked.pricePerUnit !== now.pricePerUnit)
    const live = !ev && !differs ? data.settings.livePetrol : null
    body += `<div class="rate-line">${tag}<p class="note">${differs ? `${tx('rateLocked')}: ` : ''}${rateText(draft.vehicle, rate)}${live ? ` · ${esc(cityName(live, lang()))}, ${formatDay(live.asOf, lang())} · ${sourceLink(live)}` : ''}</p>
      ${differs ? `<button type="button" class="link" data-act="use-current-rate">${tx('useCurrentRate')}</button>` : ''}
      ${!ev && !locked && !live ? `<button type="button" class="link" data-act="open-cities">${tx('liveGet')}</button>` : ''}</div>`
    return `<div id="fuel-block" class="${tag ? 'prefilled' : ''}">${body}${fuelConfirm()}</div>`
  }
  return `<div id="fuel-block">${body}${fuelConfirm()}</div>`
}

/** A copied running cost must be confirmed or changed before the shift can be saved. */
function fuelConfirm(): string {
  if (draft.fuelConfirmed) return ''
  const estimate = draft.fuelMode === 'estimate'
  const value = estimate ? `${num(draft.km)} ${tx('kmShort')}` : money(num(draft.fuelAmount))
  const copied = estimate ? 'fuelCopiedKm' : draft.vehicle === 'ev' ? 'fuelCopiedEv' : 'fuelCopied'
  return `<div class="confirm-fuel"><p>${tx(copied)}</p>
    <div class="row"><button type="button" class="btn primary" data-act="confirm-fuel">${tx(estimate ? 'fuelSameKm' : 'fuelSame', { value })}</button>
    <button type="button" class="btn" data-act="change-fuel">${tx('fuelChange')}</button></div></div>`
}

function extrasSummary(): string {
  const bits = [
    draft.date !== todayKey() ? formatDay(draft.date, lang()) : '',
    num(draft.tips) ? `${tx('tipsShort')} ${money(num(draft.tips))}` : '',
    num(draft.deduction) ? `${tx('deduction')} ${money(num(draft.deduction))}` : '',
    draft.fuelMode === 'actual' && num(draft.km) ? `${num(draft.km)} ${tx('kmShort')}` : '',
    draft.note.trim() ? tx('note') : '',
    draft.vehicle !== data.settings.vehicle ? tx(draft.vehicle === 'ev' ? 'bikeEv' : 'bikePetrol') : '',
  ].filter(Boolean)
  return bits.length ? bits.join(' · ') : tx('moreDetailsHint')
}

function extras(): string {
  const hasCut = num(draft.deduction) > 0
  const choice = (v: boolean, a: Msg, b: Msg) =>
    `<button type="button" class="choice" data-act="cut-answer" data-v="${v}" aria-pressed="${draft.deductionInPayout === v}"><b>${tx(a)}</b><small>${tx(b)}</small></button>`
  return `<div class="extras" id="extras">
    <div class="row">
      ${amountField('tips', tx('tipsShort'), draft.tips)}
      ${draft.fuelMode === 'actual' ? amountField('km', tx('km'), draft.km, { unit: '', suffix: tx('kmShort') }) : ''}
    </div>
    <div id="cut-block">
      ${amountField('deduction', tx('deduction'), draft.deduction)}
      ${hasCut ? `<div class="field"><span class="label" id="cut-q">${tx('deductionAsk')}</span>
        <div class="choices" role="group" aria-labelledby="cut-q">${choice(true, 'deductionYes', 'deductionYesHint')}${choice(false, 'deductionNo', 'deductionNoHint')}</div></div>
        <div class="field"><label class="label" for="f-reason">${tx('deductionReason')}</label><input id="f-reason" class="input" maxlength="80" data-field="deductionReason" value="${esc(draft.deductionReason)}" placeholder="${tx('reasonPlaceholder')}"></div>` : ''}
    </div>
    ${pickerField('date', 'date', tx('date'), draft.date)}
    <div class="row">${pickerField('time', 'start', tx('start'), draft.start)}${pickerField('time', 'end', tx('end'), draft.end)}</div>
    <div class="field"><span class="label">${tx('bikeType')}</span>${vehicleSwitch('draft-vehicle', draft.vehicle)}</div>
    <div class="field"><label class="label" for="f-note">${tx('note')}</label><textarea id="f-note" class="input" rows="2" maxlength="200" data-field="note" placeholder="${tx('notePlaceholder')}">${esc(draft.note)}</textarea></div>
  </div>`
}

function preview(d: Draft = draft): string {
  const s = previewShift(d, data.settings, new Date())
  if (s.payout + s.tips <= 0) return `<span class="preview-empty">${tx('previewEmpty')}</span>`
  const net = shiftDirectNet(s, data.settings)
  const rate = hourlyRate(net, d.hours)
  return `<span class="preview-main"><small>${tx('kept')}</small><b class="${net < 0 ? 'neg' : ''}">${money(net)}</b></span>
    ${rate == null ? '' : `<span class="preview-rate"><b>${money(rate)}</b><small>${tx('perHour')}</small></span>`}`
}

function renderLog(): string {
  const names = [...new Set([...data.settings.platforms, ...draft.platforms])]
  const chips = names
    .map((n) => `<button type="button" class="chip" data-act="toggle-platform" data-name="${esc(n)}" aria-pressed="${draft.platforms.includes(n)}">${esc(n)}</button>`)
    .join('')
  const hoursTag = prefillTag('hours')
  const clock = draft.start && draft.end && draft.hours > 0
    ? `<small>${formatClock(draft.start, lang())} – ${formatClock(draft.end, lang())}${draft.end < draft.start ? ` · ${tx('pastMidnight')}` : ''}</small>`
    : ''
  return `<div class="log">
    <header class="log-top">
      <button type="button" class="icon-btn" data-act="cancel-log" aria-label="${tx('cancel')}">${icon('close')}</button>
      <h1>${tx(draft.id ? 'editShift' : 'newShift')}<small>${formatDateLong(draft.date, lang())}</small></h1>
      ${draft.id ? `<button type="button" class="icon-btn neg" data-act="delete-shift" aria-label="${tx('deleteShift')}">${icon('trash')}</button>` : '<span></span>'}
    </header>
    <main class="log-body">
      <div class="field" id="platform-block"><div class="field-head"><span class="label" id="l-plat">${tx('platforms')}</span>${prefillTag('platforms')}</div>
        <div class="chips" role="group" aria-labelledby="l-plat">${chips}<button type="button" class="chip add" data-act="show-add-platform" aria-label="${tx('addPlatform')}">${icon('plus', 18)}</button></div>
        ${addingPlatform ? `<div class="row add-row"><input id="new-platform" class="input" maxlength="24" data-field="newPlatform" value="${esc(newPlatformName)}" placeholder="${tx('platformName')}" aria-label="${tx('platformName')}"><button type="button" class="btn" data-act="add-platform">${tx('add')}</button></div>` : ''}
      </div>
      ${amountField('payout', tx('payout'), draft.payout, { cls: 'big', hint: tx('enterPayout') })}
      <div class="field"><div class="field-head"><span class="label" id="l-hours">${tx('hours')}</span>${hoursTag}</div>
        <div class="stepper${hoursTag ? ' prefilled' : ''}">
          <button type="button" data-act="hours-step" data-d="-0.5" aria-label="${tx('lessHours')}">${icon('minus')}</button>
          <button type="button" class="stepper-val ${draft.hours ? '' : 'blank'}" data-pad="hours" aria-labelledby="l-hours v-hours"><span id="v-hours">${draft.hours ? hrs(draft.hours) : `0 ${tx('hoursUnit')}`}</span>${clock}</button>
          <button type="button" data-act="hours-step" data-d="0.5" aria-label="${tx('moreHours')}">${icon('plus')}</button>
        </div></div>
      ${fuelField()}
      <button type="button" class="disclose" data-act="toggle-extras" aria-expanded="${expanded}" aria-controls="extras">
        <span><b>${tx(expanded ? 'lessDetails' : 'moreDetails')}</b>${expanded ? '' : `<small>${extrasSummary()}</small>`}</span>${icon(expanded ? 'up' : 'down', 20)}</button>
      ${expanded ? extras() : ''}
    </main>
    <footer class="log-foot">
      ${formError ? `<p class="error" role="alert">${tx(formError)}</p>` : ''}
      <div class="preview" aria-live="polite">${preview()}</div>
      <button type="button" class="btn primary wide" data-act="save-shift">${tx(draft.id ? 'updateShift' : 'saveShift')}</button>
    </footer>
  </div>`
}

/* ---------- insights ---------- */

function renderInsights(): string {
  const today = todayKey()
  const from = span === 'week' ? startOfWeekMonday(today) : `${monthKey(today)}-01`
  const s = rangeSummary(from, today, data.shifts, data.costs, data.settings)
  const toggle = seg('span', 'span', span, [['week', tx('week')], ['month', tx('month')]], tx('insights'))
  if (!s.shiftCount && !s.other) {
    return `${sampleBanner()}${toggle}<div class="empty compact"><h1>${tx('emptyInsightsTitle')}</h1><p>${tx('noInsights')}</p></div>${insightView()}`
  }
  const when = span === 'week' ? `${formatDay(from, lang())} – ${formatDay(today, lang())}` : formatMonth(today, lang())
  const plats = meaningfulRates(platformRates(from, today, data.shifts, data.costs, data.settings))
  const slots = meaningfulRates(slotRates(from, today, data.shifts, data.costs, data.settings))
  const rates = (title: Msg, rows: GroupRate[], slot: boolean) => {
    if (!rows.length) return ''
    const max = Math.max(1, ...rows.map((r) => r.hourly ?? 0))
    return `<section class="block"><h2>${tx(title)}</h2><div class="list">${rows
      .map((r) => `<div class="rate"><div><strong>${esc(slot ? slotLabel(lang(), r.key as TimeSlot) : r.key)}</strong><small>${slot ? `${slotHint(lang(), r.key as TimeSlot)} · ` : ''}${hrs(r.hours)}</small></div>
        <b class="${(r.hourly ?? 0) < 0 ? 'neg' : ''}">${money(r.hourly ?? 0)}<small>${tx('perHourShort')}</small></b>
        <span class="track" aria-hidden="true"><i class="k-out" style="left:0;width:${(Math.max(0, r.hourly ?? 0) / max) * 100}%"></i></span></div>`)
      .join('')}</div></section>`
  }
  const cutTotal = s.deducted + s.deductedInPayout
  const cuts = data.shifts
    .filter((x) => (x.deduction ?? 0) > 0 && localDateKey(x.startedAt) >= from && localDateKey(x.startedAt) <= today)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  const cutBlock = cutTotal > 0
    ? `<section class="block cuts"><div class="block-head"><h2>${tx(span === 'week' ? 'weekDeductions' : 'monthDeductions')}</h2><b>${money(cutTotal)}</b></div>
      <div class="list">${cuts.map((x) => `<button type="button" class="shift" data-act="edit-shift" data-id="${esc(x.id)}"><span class="shift-main"><strong>${esc(x.deductionReason || tx('noReason'))}</strong>
        <small>${formatDay(localDateKey(x.startedAt), lang())} · ${esc(x.platforms.join(' + '))} · ${tx(x.deductionInPayout ? 'alreadyCut' : 'cutNow')}</small></span><b>${money(x.deduction ?? 0)}</b></button>`).join('')}</div></section>`
    : ''
  return `${sampleBanner()}${toggle}${hero(s, tx('kept'), when)}
    <dl class="facts"><div><dt>${tx('hoursLabel')}</dt><dd>${hrs(s.hours)}</dd></div><div><dt>${tx('workedDays')}</dt><dd>${s.workedDays}</dd></div><div><dt>${tx('shifts')}</dt><dd>${s.shiftCount}</dd></div></dl>
    ${insightView()}${routeView(s)}${cutBlock}
    ${rates('platformCompare', plats, false)}${rates('slotCompare', slots, true)}
    <p class="note block-note">${tx(plats.length || slots.length ? 'compareCostNote' : 'compareHidden')}</p>
    ${data.shifts.length ? `<button type="button" class="btn wide past-link" data-act="go" data-route="history">${icon('calendar', 20)}${tx('pastShifts')}</button>` : ''}
    <div class="stack block"><button type="button" class="btn primary wide" data-act="share-week">${icon('share', 20)}${tx('shareWeek')}</button>
    <button type="button" class="btn wide" data-act="export-csv">${icon('download', 20)}${tx('exportCsv')}</button></div>${disclaimer()}`
}

/* ---------- past shifts ---------- */

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y ?? 2026, (m ?? 1) - 1 + delta, 1)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
}

function renderHistory(): string {
  if (!data.shifts.length) {
    return `${sampleBanner()}<div class="empty compact"><h1>${tx('pastShifts')}</h1><p>${tx('noShiftsYet')}</p></div>${disclaimer()}`
  }
  const months = data.shifts.map((s) => monthKey(localDateKey(s.startedAt))).sort()
  const first = months[0] ?? monthKey(todayKey())
  const current = monthKey(todayKey())
  if (!historyMonth || historyMonth < first) historyMonth = first
  if (historyMonth > current) historyMonth = current
  const [y, m] = historyMonth.split('-').map(Number)
  const from = `${historyMonth}-01`
  const last = `${historyMonth}-${pad2(daysInMonth(y ?? 2026, (m ?? 1) - 1))}`
  const to = last < todayKey() ? last : todayKey()
  const sum = rangeSummary(from, to, data.shifts, data.costs, data.settings)
  const rows = data.shifts
    .filter((s) => monthKey(localDateKey(s.startedAt)) === historyMonth)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  let day = ''
  const list = rows
    .map((s) => {
      const key = localDateKey(s.startedAt)
      const head = key === day ? '' : `<h2 class="day-head">${formatDateLong(key, lang())}</h2>`
      day = key
      return head + shiftRow(s)
    })
    .join('')
  return `${sampleBanner()}
    <div class="month-nav">
      <button type="button" class="icon-btn" data-act="history-month" data-d="-1" aria-label="${tx('prevMonth')}" ${historyMonth <= first ? 'disabled' : ''}>${icon('back')}</button>
      <h1>${formatMonth(from, lang())}</h1>
      <button type="button" class="icon-btn" data-act="history-month" data-d="1" aria-label="${tx('nextMonth')}" ${historyMonth >= current ? 'disabled' : ''}>${icon('right')}</button>
    </div>
    ${rows.length ? `<p class="note month-sum">${tx(sum.shiftCount === 1 ? 'monthLineOne' : 'monthLine', { n: sum.shiftCount, amount: money(sum.net) })}</p><div class="history">${list}</div>` : `<p class="note month-sum">${tx('noShiftsMonth')}</p>`}
    ${disclaimer()}`
}

/* ---------- more ---------- */

function renderMore(): string {
  const s = data.settings
  const panel = (title: Msg, body: string, id = '') => `<section class="panel" ${id ? `id="${id}"` : ''}><h2>${tx(title)}</h2>${body}</section>`
  const month = monthKey(todayKey())
  const costs = data.costs
    .filter((c) => !c.recurring || monthlyCostActive(c, month))
    .map((c) => `<div class="cost"><span><strong>${esc(c.label || kindLabel(lang(), c.kind))}</strong><small>${c.recurring ? tx('recurring') : formatDateNumeric(c.date)}</small></span>
      <b>${money(c.amount)}</b>${c.recurring ? `<button type="button" class="link" data-act="edit-cost" data-id="${esc(c.id)}">${tx('changeCost')}</button>` : ''}<button type="button" class="icon-btn neg" data-act="delete-cost" data-id="${esc(c.id)}" aria-label="${tx('delete')} ${esc(c.label || kindLabel(lang(), c.kind))}">${icon('trash', 20)}</button></div>`)
    .join('')
  const pending = costChange && data.costs.find((c) => c.id === costChange?.id)
  const changeBox = pending && costChange
    ? `<div class="confirm" role="alert"><p>${tx('costChangeAsk', { amount: money(costChange.amount) })}</p><div class="stack">
        <button type="button" class="btn primary wide" data-act="save-cost-change">${tx('costFromThisMonth')}</button>
        <button type="button" class="btn wide" data-act="correct-cost">${tx('costCorrect')}</button>
        <button type="button" class="btn wide" data-act="cancel-cost-change">${tx('cancel')}</button></div></div>`
    : ''
  return `${sampleBanner()}
    ${panel('language', seg('lang', 'lang', lang(), [['en', 'English'], ['hi', 'हिंदी']], tx('language')))}
    ${panel('theme', seg('theme', 'theme', s.theme, [['system', tx('themeSystem')], ['light', tx('themeLight')], ['dark', tx('themeDark')]], tx('theme')))}
    ${panel('goal', `${s.goalPeriod === 'week' ? `<div class="field">${seg('goal-period', 'period', 'week', [['day', tx('goalPeriodDay')], ['week', tx('goalPeriodWeek')]], tx('goal'))}</div>` : ''}
      ${amountField('goal', tx(s.goalPeriod === 'week' ? 'goalWeek' : 'costAmount'), s.goalAmount)}<p class="note">${tx('goalHint')}</p>
      ${s.goalAmount ? `<button type="button" class="link" data-act="clear-goal">${tx('noGoal')}</button>` : ''}`)}
    ${panel('vehicle', `<div class="field">${vehicleSwitch('set-vehicle', s.vehicle)}</div>${vehicleFields(s.vehicle)}${s.vehicle === 'ev' ? `<p class="note">${tx('evPlanHint')}</p>` : ''}`, 'bike-panel')}
    ${panel('costs', `${costs ? `<div class="list">${costs}</div>` : ''}${changeBox}
      <div class="field"><label class="label" for="f-kind">${tx('costKind')}</label><select id="f-kind" class="input" data-field="costKind">${COST_KINDS.map((k) => `<option value="${k}" ${costDraft.kind === k ? 'selected' : ''}>${kindLabel(lang(), k)}</option>`).join('')}</select></div>
      ${amountField('cost', tx('costAmount'), costDraft.amount)}
      <label class="check"><input type="checkbox" data-field="costRecurring" ${costDraft.recurring ? 'checked' : ''}>${tx('recurring')}</label>
      ${costDraft.recurring ? `<p class="note">${tx('recurringNote')}</p><p class="note">${tx('recurringHistory')}</p>` : pickerField('date', 'costDate', tx('date'), costDraft.date)}
      <button type="button" class="btn wide" data-act="save-cost" ${num(costDraft.amount) ? '' : 'disabled'}>${icon('plus', 20)}${tx('addCost')}</button>`)}
    ${panel('backup', `<p class="note">${tx('backupBody')}</p><div class="stack">
      <button type="button" class="btn wide" data-act="backup">${tx('downloadBackup')}</button>
      <button type="button" class="btn wide" data-act="restore">${tx('restoreBackup')}</button>
      <input id="restore-file" hidden type="file" accept="application/json,.json">
      ${pendingRestore ? `<div class="confirm" role="alert"><p>${tx('restoreConfirm', { n: pendingRestore.shifts.length })}</p><div class="row"><button type="button" class="btn" data-act="cancel-restore">${tx('cancel')}</button><button type="button" class="btn primary" data-act="confirm-restore">${tx('restore')}</button></div></div>` : ''}
      <button type="button" class="btn wide" data-act="export-csv">${tx('exportCsv')}</button></div>`)}
    ${panel('sampleData', `<div class="stack">${data.sample
      ? `<button type="button" class="btn wide" data-act="clear-sample">${tx('clearSample')}</button>`
      : confirmSample
        ? `<div class="confirm" role="alert"><p>${tx('loadSampleConfirm')}</p><div class="row"><button type="button" class="btn" data-act="cancel-sample">${tx('cancel')}</button><button type="button" class="btn primary" data-act="confirm-sample">${tx('loadSampleYes')}</button></div></div>`
        : `<button type="button" class="btn wide" data-act="load-sample">${tx('loadSample')}</button>`}</div>`)}
    ${panel('about', `<p>${tx('aboutBody')}</p><p class="note">${tx('offlineReady')}</p><p class="note">${tx('installHint')}</p>`)}${disclaimer()}`
}

/* ---------- number pad ---------- */

const PAD_LABEL: Record<string, Msg> = {
  payout: 'payout', tips: 'tips', km: 'km', fuel: 'fuelHow', deduction: 'deduction', hours: 'hours',
  mileage: 'mileage', petrol: 'petrolPrice', evRange: 'evRange', evCost: 'evChargeCost', goal: 'goal', cost: 'costAmount', costEdit: 'costAmount', onboardEmi: 'emi',
}
const isDraftField = (f: string) => ['payout', 'tips', 'km', 'fuel', 'deduction', 'hours'].includes(f)

function padValue(f: string): string {
  const s = data.settings
  const n = (v: number | null) => (v ? String(v) : '')
  switch (f) {
    case 'fuel': return draft.fuelAmount
    case 'hours': return draft.hours ? String(Math.round(draft.hours * 100) / 100) : ''
    case 'mileage': return n(s.mileageKmPerL)
    case 'petrol': return n(s.petrolPricePerL)
    case 'evRange': return n(s.evRangeKm)
    case 'evCost': return n(s.evChargeCost)
    case 'goal': return n(s.goalAmount)
    case 'cost': return costDraft.amount
    case 'costEdit': return data.costs.find((c) => c.id === costEditId)?.amount ? String(data.costs.find((c) => c.id === costEditId)!.amount) : ''
    case 'onboardEmi': return onboardEmi
    default: return draft[f as Exclude<MoneyField, 'fuel'>] ?? ''
  }
}

function writeDraft(d: Draft, f: string, v: string): void {
  if (f === 'fuel') d.fuelAmount = v
  else if (f === 'hours') setHours(d, num(v))
  else d[f as Exclude<MoneyField, 'fuel'>] = v
}

function padPreview(): string {
  if (!pad) return ''
  const copy = { ...draft }
  if (!pad.fresh) writeDraft(copy, pad.field, pad.value)
  return preview(copy)
}

/** The next empty essential field, so a first-time entry flows without reopening the pad. */
function nextPadField(): string | null {
  if (!pad || !num(pad.value)) return null
  const fuelKey = draft.fuelMode === 'estimate' ? (draftRate(draft, data.settings) ? 'km' : null) : 'fuel'
  const order = ['payout', 'hours', ...(fuelKey ? [fuelKey] : [])]
  const i = order.indexOf(pad.field)
  if (i < 0) return null
  return order.slice(i + 1).find((f) => !padValue(f)) ?? null
}

function padLabel(f: string): string {
  return tx(f === 'fuel' && draft.vehicle === 'ev' ? 'evHow' : (PAD_LABEL[f] ?? 'costAmount'))
}

/** Once the essentials are filled, the shift can be saved straight from the keypad. */
function canSaveFromPad(): boolean {
  if (!pad || pad.fresh || expanded || !num(pad.value)) return false
  const essential = pad.field === 'payout' || pad.field === 'hours' || pad.field === 'fuel' || (pad.field === 'km' && draft.fuelMode === 'estimate')
  if (!essential) return false
  const copy = { ...draft }
  writeDraft(copy, pad.field, pad.value)
  return validateDraft(copy, data.settings) == null
}

function padActions(): string {
  const next = nextPadField()
  if (!next && canSaveFromPad()) {
    return `<button type="button" class="btn" data-act="pad-done">${tx('done')}</button><button type="button" class="btn primary" data-act="pad-save">${tx(draft.id ? 'updateShift' : 'saveShift')}</button>`
  }
  return next
    ? `<button type="button" class="btn" data-act="pad-done">${tx('done')}</button><button type="button" class="btn primary" data-act="pad-next">${tx('next')}: ${padLabel(next)}</button>`
    : `<button type="button" class="btn primary" data-act="pad-done">${tx('done')}</button>`
}

function padDisplay(): string {
  if (!pad) return ''
  const f = pad.field
  const v = esc(pad.value || '0')
  if (f === 'hours') return `${v} <small>${tx('hoursUnit')}</small>`
  if (f === 'km' || f === 'evRange' || f === 'mileage') return `${v} <small>${tx(f === 'mileage' ? 'mileageHint' : 'kmShort')}</small>`
  return `₹${v}`
}

function renderPad(): string {
  if (!pad) return ''
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del']
  return `<div class="overlay" data-act="pad-done"><div class="sheet pad" data-stop role="dialog" aria-modal="true" aria-label="${padLabel(pad.field)}">
    ${isDraftField(pad.field) ? `<div class="preview" id="pad-preview" aria-live="polite">${padPreview()}</div>` : ''}
    <div class="pad-top"><span class="label">${padLabel(pad.field)}</span><output id="pad-display" class="pad-display ${pad.value ? (pad.fresh ? 'fresh' : '') : 'blank'}">${padDisplay()}</output></div>
    <div class="pad-grid">${keys.map((k) => `<button type="button" data-act="pad-key" data-key="${k}" ${k === 'del' ? `aria-label="${tx('backspace')}"` : ''}>${k === 'del' ? icon('erase', 24) : k}</button>`).join('')}</div>
    <div class="pad-actions" id="pad-actions">${padActions()}</div>
  </div></div>`
}

function openPad(field: string): void {
  const value = padValue(field)
  pad = { field, value, fresh: value !== '' }
  render()
}

function pressKey(key: string): void {
  if (!pad) return
  let v = pad.value
  if (key === 'del') v = v.slice(0, -1)
  else {
    if (pad.fresh) v = ''
    if (key === '.') v = v.includes('.') ? v : `${v || '0'}.`
    else if (v.replace('.', '').length < 7) v = v === '0' ? key : v + key
  }
  pad.value = v
  pad.fresh = false
  const out = document.querySelector('#pad-display')
  if (out) {
    out.innerHTML = padDisplay()
    out.className = `pad-display ${v ? '' : 'blank'}`
  }
  const p = document.querySelector('#pad-preview')
  if (p) p.innerHTML = padPreview()
  const a = document.querySelector('#pad-actions')
  if (a) a.innerHTML = padActions()
}

async function commitPad(): Promise<void> {
  if (!pad) return
  const { field, value, fresh } = pad
  pad = null
  if (fresh) return
  const v = num(value) ? String(num(value)) : ''
  const n = num(value) || null
  const s = data.settings
  if (isDraftField(field)) {
    writeDraft(draft, field, v)
    if (field === 'hours' || field === 'fuel' || field === 'km') unfill(field)
    if (field === 'fuel' || field === 'km') draft.fuelConfirmed = true
    if (field === 'deduction' && !v) draft.deductionInPayout = null
    formError = null
    return
  }
  switch (field) {
    case 'mileage': return changeRates(() => (s.mileageKmPerL = n))
    case 'evRange': return changeRates(() => (s.evRangeKm = n))
    case 'evCost': return changeRates(() => (s.evChargeCost = n))
    case 'petrol':
      if (s.livePetrol && n === s.petrolPricePerL) return
      priceFailed = false
      return changeRates(() => {
        s.petrolPricePerL = n
        s.livePetrol = null
      })
    case 'goal':
      s.goalAmount = n
      s.goalPeriod = n ? (s.goalPeriod ?? 'day') : null
      return persist()
    case 'cost': costDraft.amount = v; return
    case 'costEdit':
      if (costEditId && num(v)) costChange = { id: costEditId, amount: num(v) }
      costEditId = null
      return
    case 'onboardEmi': onboardEmi = v
  }
}

/* ---------- shell ---------- */

let scrollTop = false

function go(r: Route): void {
  route = r
  scrollTop = true
  priceChecked = false
  confirmSample = false
}

function render(): void {
  applyChrome()
  const root = document.querySelector('#app')
  if (!root) return
  const layers = renderPad() + renderCityPicker() +
    (toast ? `<div class="toast" role="status"><span>${esc(toast.message)}</span>${toast.undo ? `<button type="button" data-act="undo">${tx('undo')}</button>` : ''}</div>` : '')
  const y = window.scrollY
  const chipX = document.querySelector('.chips')?.scrollLeft ?? 0
  if (!data.settings.onboardingDone) root.innerHTML = renderOnboarding() + layers
  else if (route === 'log') root.innerHTML = renderLog() + layers
  else {
    const main = route === 'insights' ? renderInsights() : route === 'more' ? renderMore() : route === 'history' ? renderHistory() : renderHome()
    const nav = (r: Route, i: IconName, label: Msg) =>
      `<button type="button" data-act="go" data-route="${r}" ${route === r ? 'aria-current="page"' : ''}>${icon(i)}<span>${tx(label)}</span></button>`
    root.innerHTML = `<div class="shell"><header class="top"><span class="brand">${mark()}${tx('appName')}</span>
      <button type="button" class="lang-btn" data-act="toggle-lang" aria-label="${tx('switchLang')}" lang="${lang() === 'hi' ? 'en' : 'hi'}">${lang() === 'hi' ? 'English' : 'हिंदी'}</button></header>
      <main>${main}</main></div>
      <nav class="dock" aria-label="${tx('mainNav')}">${nav('home', 'home', 'home')}
      <button type="button" class="dock-add" data-act="new-shift">${icon('plus')}<span>${tx('logShift')}</span></button>
      ${nav('insights', 'insights', 'insights')}${nav('more', 'more', 'more')}</nav>${layers}`
  }
  const chips = document.querySelector('.chips')
  if (chips && !scrollTop) chips.scrollLeft = chipX
  window.scrollTo(0, scrollTop ? 0 : y)
  scrollTop = false
}

/* ---------- actions ---------- */

async function saveShift(): Promise<void> {
  formError = validateDraft(draft, data.settings)
  if (formError) {
    if (formError === 'needDeductionAnswer') expanded = true
    render()
    const target = { needPlatform: '#platform-block', needPayout: '[data-pad="payout"]', needHours: '.stepper', needRate: '#fuel-block', needFuelConfirm: '#fuel-block', needDeductionAnswer: '#cut-block' }[formError]
    document.querySelector(target)?.scrollIntoView({ block: 'center' })
    return
  }
  const prev = draft.id ? data.shifts.find((s) => s.id === draft.id) : undefined
  const shift = draftToShift(draft, data.settings, new Date(), prev)
  data.shifts = prev ? data.shifts.map((s) => (s.id === prev.id ? shift : s)) : [...data.shifts, shift]
  data.settings.lastPlatforms = [...draft.platforms]
  data.settings.lastFuelMode = draft.fuelMode
  if (fromTimer || timerDraft) data.timerStartedAt = null
  timerDraft = false
  await persist()
  showToast(tx(prev ? 'shiftUpdated' : 'shiftSaved'))
  go(prev ? logReturn : 'home')
  render()
}
let timerDraft = false

async function loadSample(): Promise<void> {
  const kept = data.settings
  data = buildSampleData(kept.lang, kept.vehicle)
  Object.assign(data.settings, {
    theme: kept.theme,
    livePetrol: kept.livePetrol,
    mileageKmPerL: kept.mileageKmPerL ?? data.settings.mileageKmPerL,
    petrolPricePerL: kept.petrolPricePerL ?? data.settings.petrolPricePerL,
    evRangeKm: kept.evRangeKm,
    evChargeCost: kept.evChargeCost,
  })
  await persist()
  showToast(tx('sampleLoaded'))
  go('home')
}

async function finishOnboarding(): Promise<void> {
  if (num(onboardEmi)) data.costs = [...data.costs, withMonthlyStart({ id: crypto.randomUUID(), kind: 'emi', label: '', amount: num(onboardEmi), recurring: true, date: todayKey() }, monthKey(todayKey()))]
  onboardEmi = ''
  data.settings.onboardingDone = true
  go('home')
  await persist()
}

async function onClick(event: Event): Promise<void> {
  const target = event.target as HTMLElement
  if (target instanceof HTMLInputElement && (target.type === 'date' || target.type === 'time')) {
    try { target.showPicker() } catch { /* The browser opens its own picker. */ }
    return
  }
  const el = target.closest<HTMLElement>('[data-act], [data-pad]')
  if (!el) return
  const stop = target.closest('[data-stop]')
  if (stop && el.contains(stop) && el !== stop) return
  const ds = el.dataset
  if (ds.pad) return openPad(ds.pad)
  const s = data.settings

  switch (ds.act) {
    case 'pad-key': return pressKey(ds.key ?? '')
    case 'pad-done': await commitPad(); break
    case 'pad-save': await commitPad(); return saveShift()
    case 'pad-next': {
      const next = nextPadField()
      await commitPad()
      if (next) return openPad(next)
      break
    }
    case 'lang': s.lang = ds.lang === 'hi' ? 'hi' : 'en'; await persist(); break
    case 'toggle-lang': s.lang = s.lang === 'hi' ? 'en' : 'hi'; toast = null; await persist(); break
    case 'theme': s.theme = ds.theme as ThemePref; await persist(); break
    case 'go':
      if (ds.route === 'history') historyMonth = monthKey(todayKey())
      go(ds.route as Route)
      break
    case 'new-shift': timerDraft = false; toast = null; logReturn = 'home'; openLog(newDraft(data, todayKey())); break
    case 'cancel-log': timerDraft = false; go(draft.id ? logReturn : 'home'); break
    case 'history-month': historyMonth = shiftMonth(historyMonth, Number(ds.d)); scrollTop = true; break
    case 'confirm-fuel': draft.fuelConfirmed = true; formError = null; break
    case 'change-fuel': return openPad(draft.fuelMode === 'estimate' ? 'km' : 'fuel')
    case 'start-timer': data.timerStartedAt = new Date().toISOString(); scrollTop = true; await persist(); break
    case 'stop-timer':
      if (!data.timerStartedAt) return
      timerDraft = true
      openLog(newDraft(data, todayKey(), { startedAt: data.timerStartedAt, now: new Date() }), true)
      break
    case 'edit-shift': {
      const shift = data.shifts.find((x) => x.id === ds.id)
      if (!shift) return
      timerDraft = false
      toast = null
      logReturn = route === 'log' ? logReturn : route
      openLog(editDraft(shift, s))
      break
    }
    case 'toggle-platform': {
      const n = ds.name ?? ''
      draft.platforms = draft.platforms.includes(n) ? draft.platforms.filter((p) => p !== n) : [...draft.platforms, n]
      unfill('platforms')
      formError = null
      break
    }
    case 'show-add-platform':
      addingPlatform = !addingPlatform
      render()
      document.querySelector<HTMLInputElement>('#new-platform')?.focus()
      return
    case 'add-platform': {
      const n = newPlatformName.trim()
      if (n) {
        if (!s.platforms.includes(n)) s.platforms = [...s.platforms, n]
        if (!draft.platforms.includes(n)) draft.platforms = [...draft.platforms, n]
        unfill('platforms')
        formError = null
        await persist()
      }
      addingPlatform = false
      newPlatformName = ''
      break
    }
    case 'hours-step': {
      const d = Number(ds.d)
      const snapped = d > 0 ? Math.floor(draft.hours * 2 + 0.01) / 2 + 0.5 : Math.ceil(draft.hours * 2 - 0.01) / 2 - 0.5
      setHours(draft, snapped)
      unfill('hours')
      formError = null
      break
    }
    case 'fuel-mode':
      draft.fuelMode = ds.mode === 'estimate' ? 'estimate' : 'actual'
      if (draft.fuelMode === 'actual' && draft.prefilled.includes('km')) {
        draft.km = ''
        unfill('km')
      }
      if (draft.fuelMode === 'estimate' && draft.prefilled.includes('fuel')) {
        draft.fuelAmount = ''
        unfill('fuel')
      }
      if (!draft.prefilled.includes('fuel') && !draft.prefilled.includes('km')) draft.fuelConfirmed = true
      formError = null
      break
    case 'toggle-extras':
      expanded = !expanded
      render()
      if (expanded) document.querySelector('.disclose')?.scrollIntoView({ block: 'start' })
      return
    case 'cut-answer': draft.deductionInPayout = ds.v === 'true'; formError = null; break
    case 'set-vehicle': s.vehicle = ds.vehicle === 'ev' ? 'ev' : 'petrol'; await persist(); break
    case 'draft-vehicle':
      draft.vehicle = ds.vehicle === 'ev' ? 'ev' : 'petrol'
      if (draft.prefilled.includes('fuel')) { draft.fuelAmount = ''; unfill('fuel') }
      if (!draft.prefilled.includes('fuel') && !draft.prefilled.includes('km')) draft.fuelConfirmed = true
      break
    case 'use-current-rate': draft.lockedRate = null; break
    case 'save-shift': return saveShift()
    case 'delete-shift': {
      const prev = data.shifts.find((x) => x.id === draft.id)
      if (!prev) return
      data.shifts = data.shifts.filter((x) => x.id !== prev.id)
      await persist()
      showToast(tx('shiftDeleted'), () => { data.shifts = [...data.shifts, prev] })
      go(logReturn)
      break
    }
    case 'open-cities':
    case 'retry-prices': {
      cityPicker ??= { query: '' }
      const pending = loadPrices(ds.act === 'retry-prices' ? 0 : AUTO_REFRESH_MS)
      render()
      await pending
      return renderAfterFetch()
    }
    case 'close-cities': cityPicker = null; break
    case 'pick-city': {
      const q = freshQuotes(prices, todayKey()).find((x) => x.slug === ds.slug)
      if (!q) return
      cityPicker = null
      priceFailed = priceChecked = false
      await applyQuote(q)
      break
    }
    case 'refresh-price': {
      const pending = loadPrices(MANUAL_REFRESH_MS)
      render()
      priceChecked = await pending
      break
    }
    case 'stop-live':
      s.livePetrol = null
      priceFailed = priceChecked = false
      await persist()
      return openPad('petrol')
    case 'span': span = ds.span === 'month' ? 'month' : 'week'; break
    case 'share-week':
      try { await shareWeeklySummary(data); return } catch { showToast(tx('shareFailed')) }
      break
    case 'export-csv': downloadCsv(data); showToast(tx('csvReady')); break
    case 'backup': downloadBackup(data); showToast(tx('backupReady')); break
    case 'restore': document.querySelector<HTMLInputElement>('#restore-file')?.click(); return
    case 'cancel-restore': pendingRestore = null; break
    case 'confirm-restore':
      if (!pendingRestore) return
      data = pendingRestore
      data.settings.onboardingDone = true
      pendingRestore = null
      await persist()
      showToast(tx('restoreOk'))
      go('home')
      autoRefreshPrice()
      break
    case 'load-sample':
      if (data.shifts.length || data.costs.length) { confirmSample = true; break }
      await loadSample()
      break
    case 'confirm-sample': await loadSample(); break
    case 'cancel-sample': confirmSample = false; break
    case 'clear-sample': {
      const before = data
      data = emptyData()
      Object.assign(data.settings, {
        lang: s.lang, theme: s.theme, onboardingDone: true, vehicle: s.vehicle,
        evRangeKm: s.evRangeKm, evChargeCost: s.evChargeCost,
        livePetrol: s.livePetrol, petrolPricePerL: s.livePetrol?.price ?? null,
      })
      await persist()
      showToast(tx('sampleCleared'), () => { data = before })
      go('home')
      break
    }
    case 'goal-period': s.goalPeriod = ds.period === 'week' ? 'week' : 'day'; await persist(); break
    case 'clear-goal': s.goalPeriod = null; s.goalAmount = null; await persist(); break
    case 'save-cost':
      if (!num(costDraft.amount)) return
      {
        const added: Cost = { id: crypto.randomUUID(), kind: costDraft.kind, label: '', amount: num(costDraft.amount), recurring: costDraft.recurring, date: costDraft.date }
        data.costs = [...data.costs, added.recurring ? withMonthlyStart(added, monthKey(todayKey())) : added]
      }
      costDraft = blankCost()
      costChange = null
      await persist()
      showToast(tx('costSaved'))
      break
    case 'edit-cost': {
      const cost = data.costs.find((c) => c.id === ds.id)
      if (!cost?.recurring) return
      costEditId = cost.id
      costChange = null
      return openPad('costEdit')
    }
    case 'save-cost-change': {
      if (!costChange) return
      const month = monthKey(todayKey())
      data.costs = data.costs.map((c) => (c.id === costChange!.id ? changeMonthlyCost(c, month, costChange!.amount) : c))
      costChange = null
      await persist()
      showToast(tx('costChanged'))
      break
    }
    case 'correct-cost': {
      if (!costChange) return
      data.costs = data.costs.map((c) => (c.id === costChange!.id ? correctMonthlyCost(c, costChange!.amount) : c))
      costChange = null
      await persist()
      showToast(tx('costCorrected'))
      break
    }
    case 'cancel-cost-change': costChange = null; break
    case 'delete-cost': {
      const prev = data.costs.find((c) => c.id === ds.id)
      if (!prev) return
      if (prev.recurring) {
        data.costs = data.costs.map((c) => (c.id === prev.id ? stopMonthlyCost(c, monthKey(todayKey())) : c))
        await persist()
        showToast(tx('costStopped'), () => { data.costs = data.costs.map((c) => (c.id === prev.id ? prev : c)) })
      } else {
        data.costs = data.costs.filter((c) => c.id !== prev.id)
        await persist()
        showToast(tx('costDeleted'), () => { data.costs = [...data.costs, prev] })
      }
      break
    }
    case 'onb-next':
      if (step >= 3) await finishOnboarding()
      else { step += 1; scrollTop = true }
      break
    case 'onb-back': step = Math.max(0, step - 1); scrollTop = true; break
    case 'onb-skip': await finishOnboarding(); break
    case 'undo':
      toast?.undo?.()
      toast = null
      await persist()
      break
    default: return
  }
  render()
}

function onInput(event: Event): void {
  const el = event.target as HTMLInputElement
  switch (el.dataset.field) {
    case 'citySearch':
      if (cityPicker) {
        cityPicker.query = el.value
        const list = document.querySelector('#city-list')
        if (list) list.innerHTML = cityRows()
      }
      break
    case 'newPlatform': newPlatformName = el.value; break
    case 'deductionReason': draft.deductionReason = el.value; break
    case 'note': draft.note = el.value; break
  }
}

async function onChange(event: Event): Promise<void> {
  const el = event.target as HTMLInputElement
  if (el.id === 'restore-file') {
    const file = el.files?.[0]
    if (!file) return
    pendingRestore = parseBackup(await file.text())
    if (!pendingRestore) showToast(tx('restoreBad'))
    render()
    document.querySelector('.confirm')?.scrollIntoView({ block: 'center' })
    return
  }
  switch (el.dataset.field) {
    case 'date': if (el.value) draft.date = el.value; break
    case 'start':
    case 'end':
      if (el.dataset.field === 'start') setClock(draft, el.value, draft.end)
      else setClock(draft, draft.start, el.value)
      unfill('hours')
      formError = null
      break
    case 'costKind': costDraft.kind = el.value as CostKind; return
    case 'costDate': if (el.value) costDraft.date = el.value; break
    case 'costRecurring': costDraft.recurring = el.checked; break
    default: return
  }
  render()
}

function onKey(event: KeyboardEvent): void {
  if (pad) {
    if (/^[0-9.]$/.test(event.key)) pressKey(event.key)
    else if (event.key === 'Backspace') pressKey('del')
    else if (event.key === 'Enter' || event.key === 'Escape') void commitPad().then(render)
    else return
    event.preventDefault()
  } else if (cityPicker && event.key === 'Escape') {
    cityPicker = null
    render()
  } else if (event.key === 'Enter' && (event.target as HTMLElement).id === 'new-platform') {
    document.querySelector<HTMLElement>('[data-act="add-platform"]')?.click()
  }
}

export async function startApp(): Promise<void> {
  data = await loadData()
  await persist()
  prices = readPriceCache()
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyChrome)
  document.addEventListener('click', (e) => void onClick(e))
  document.addEventListener('input', onInput)
  document.addEventListener('change', (e) => void onChange(e))
  document.addEventListener('keydown', onKey)
  window.addEventListener('online', autoRefreshPrice)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') autoRefreshPrice()
  })
  window.setInterval(() => {
    const el = document.querySelector('#elapsed')
    if (el) el.textContent = timerElapsed()
  }, 10_000)
  render()
  autoRefreshPrice()
}
