import { breakdown, keptPercent } from './breakdown.ts'
import { fuelForShift, localDateKey, rangeSummary, shiftDeduction, shiftDirectNet, shiftDurationHours, roundHours, startOfWeekMonday, vehicleOf } from './calc.ts'
import { formatDateNumeric, formatDay, formatHours, formatMoney, timeFromIso, todayKey } from './format.ts'
import { t } from './i18n.ts'
import type { AppData } from './types.ts'

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  // Some mobile browsers start the download after click() returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function downloadBackup(data: AppData): void {
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `asli-kamai-backup-${todayKey()}.json`)
}

function cell(value: string | number | null | undefined): string {
  if (value == null) return ''
  if (typeof value === 'number') return String(value)
  // Keep spreadsheets from running rider-typed text as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

const COLUMNS = [
  'type', 'date', 'start', 'end', 'hours', 'platforms', 'payout', 'tips', 'km', 'vehicle', 'fuel_mode',
  'fuel_cost', 'deduction', 'deduction_reason', 'deduction_already_in_payout', 'take_home', 'note',
  'cost_kind', 'cost_label', 'cost_amount', 'recurring', 'id',
]

export function buildCsv(data: AppData): string {
  const rows: Record<string, string | number>[] = []
  for (const s of [...data.shifts].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    const d = shiftDeduction(s)
    const deduction = d.subtracted + d.alreadyInPayout
    rows.push({
      type: 'shift',
      date: formatDateNumeric(localDateKey(s.startedAt)),
      start: s.timeApprox ? '' : timeFromIso(s.startedAt),
      end: s.timeApprox ? '' : timeFromIso(s.endedAt),
      hours: roundHours(shiftDurationHours(s.startedAt, s.endedAt)),
      platforms: s.platforms.join(' | '),
      payout: s.payout,
      tips: s.tips,
      km: s.km || '',
      vehicle: vehicleOf(s),
      fuel_mode: s.fuelMode,
      fuel_cost: fuelForShift(s, data.settings).amount,
      deduction: deduction || '',
      deduction_reason: deduction ? (s.deductionReason ?? '') : '',
      deduction_already_in_payout: deduction ? (s.deductionInPayout ? 'yes' : 'no') : '',
      take_home: shiftDirectNet(s, data.settings),
      note: s.note ?? '',
      id: s.id,
    })
  }
  for (const c of data.costs) {
    rows.push({
      type: 'cost',
      date: formatDateNumeric(c.date),
      cost_kind: c.kind,
      cost_label: c.label,
      cost_amount: c.amount,
      recurring: c.recurring ? 'yes' : 'no',
      id: c.id,
    })
  }
  return [COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(','))].join('\r\n')
}

export function downloadCsv(data: AppData): void {
  // The byte order mark makes Excel read Hindi correctly.
  downloadBlob(new Blob(['\uFEFF', buildCsv(data)], { type: 'text/csv;charset=utf-8' }), `asli-kamai-${todayKey()}.csv`)
}

const FONT = '"Kamai Marks", "Anek Devanagari Variable", "Noto Sans Devanagari", sans-serif'

export async function renderWeeklySummary(data: AppData, today = todayKey()): Promise<HTMLCanvasElement> {
  const lang = data.settings.lang
  const from = startOfWeekMonday(today)
  const s = rangeSummary(from, today, data.shifts, data.costs, data.settings)
  const stops = breakdown(s, lang, data.settings.vehicle)
  const money = (n: number, sign = false) => formatMoney(n, lang, sign)
  const sample = `${t(lang, 'appName')} ${t(lang, 'breakdown')} ₹0123456789`
  await Promise.all([400, 600, 700].map((w) => document.fonts.load(`${w} 40px ${FONT}`, `${sample}·`))).catch(() => [])

  const W = 1080
  const top = 600
  const rowH = 104
  const H = top + 150 + stops.length * rowH + 190
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')

  const green = '#0B3D2E'
  const yellow = '#F6C21C'
  const ink = '#10201A'
  const muted = '#4A5A53'
  const colors = { in: '#7C8B84', fuel: '#B4530A', deduction: '#B3261E', other: '#5B5FA8', out: '#0E6B4A' }

  const text = (str: string, x: number, y: number, size: number, weight: number, color: string, align: CanvasTextAlign = 'left', max = 920) => {
    ctx.font = `${weight} ${size}px ${FONT}`
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(str, x, y, max)
  }

  ctx.fillStyle = '#F3F5F2'
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = green
  ctx.fillRect(0, 0, W, top)

  // Milestone mark.
  ctx.save()
  ctx.translate(62, 52)
  ctx.scale(1.25, 1.25)
  ctx.fillStyle = yellow
  ctx.fill(new Path2D('M17 27a15 15 0 0 1 30 0v1H17z'))
  ctx.fillStyle = '#fff'
  ctx.fillRect(17, 32, 30, 20)
  ctx.strokeStyle = green
  ctx.lineWidth = 3.6
  ctx.lineCap = 'round'
  ctx.stroke(new Path2D('M23 39h18M23 45h11'))
  ctx.restore()
  text(t(lang, 'appName'), 160, 110, 44, 700, '#fff')

  if (data.sample) {
    ctx.fillStyle = yellow
    ctx.beginPath()
    ctx.roundRect(W - 80 - 260, 70, 260, 56, 28)
    ctx.fill()
    text(t(lang, 'shareSample'), W - 210, 109, 30, 700, ink, 'center', 230)
  }

  text(t(lang, 'kept'), 80, 210, 38, 600, '#fff', 'left', 440)
  text(`${formatDay(from, lang)} – ${formatDay(today, lang)}`, W - 80, 210, 38, 500, '#CFE3DA', 'right', 460)
  text(money(s.net), 74, 370, 170, 700, '#fff')
  const hourly = s.hourly == null ? t(lang, 'noHourly') : `${money(s.hourly)} ${t(lang, 'perHour')}`
  text(hourly, 80, 445, 52, 600, yellow)

  const pct = keptPercent(s)
  if (pct != null) {
    const parts = [
      { v: s.net, c: '#FFFFFF' },
      ...stops.filter((x) => x.amount < 0).map((x) => ({ v: -x.amount, c: { in: '#fff', out: '#fff', fuel: '#F0A04B', deduction: '#FF8A80', other: '#A5A8F0' }[x.kind] })),
    ].filter((p) => p.v > 0)
    const room = 920 - 8 * (parts.length - 1)
    let x = 80
    for (const p of parts) {
      const w = (room * p.v) / s.gross
      ctx.fillStyle = p.c
      ctx.beginPath()
      ctx.roundRect(x, 490, Math.max(6, w), 20, 6)
      ctx.fill()
      x += w + 8
    }
    text(t(lang, 'keptShare', { pct }), 80, 560, 34, 500, '#CFE3DA')
  }

  text(t(lang, 'breakdown'), 80, top + 95, 42, 700, ink)
  const y0 = top + 180
  ctx.strokeStyle = '#B9C4BE'
  ctx.lineWidth = 5
  ctx.setLineDash([4, 14])
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(100, y0 - 12)
  ctx.lineTo(100, y0 - 12 + (stops.length - 1) * rowH)
  ctx.stroke()
  ctx.setLineDash([])

  stops.forEach((stop, i) => {
    const y = y0 + i * rowH
    const out = stop.kind === 'out'
    ctx.beginPath()
    ctx.arc(100, y - 12, out ? 20 : 14, 0, Math.PI * 2)
    ctx.fillStyle = colors[stop.kind]
    ctx.fill()
    if (stop.kind === 'in') {
      ctx.beginPath()
      ctx.arc(100, y - 12, 7, 0, Math.PI * 2)
      ctx.fillStyle = '#F3F5F2'
      ctx.fill()
    }
    text(stop.label, 150, y, out ? 44 : 38, out ? 700 : 500, out ? ink : muted, 'left', 560)
    text(money(stop.shown, !out), W - 80, y, out ? 48 : 40, out ? 700 : 600, out ? (stop.amount < 0 ? '#B3261E' : colors.out) : ink, 'right', 280)
  })

  const fy = y0 + stops.length * rowH + 10
  ctx.fillStyle = '#D5DCD8'
  ctx.fillRect(80, fy - 50, 920, 3)
  text(`${t(lang, 'hoursLabel')}: ${formatHours(s.hours, lang)}   ·   ${t(lang, 'shifts')}: ${s.shiftCount}`, 80, fy + 15, 36, 600, ink)
  text(t(lang, 'shareFooter'), 80, fy + 90, 30, 400, muted)
  return canvas
}

export async function shareWeeklySummary(data: AppData): Promise<void> {
  const canvas = await renderWeeklySummary(data)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('blob')
  const file = new File([blob], `asli-kamai-week-${todayKey()}.png`, { type: 'image/png' })
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: t(data.settings.lang, 'shareTitle') })
      return
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
    }
  }
  downloadBlob(blob, file.name)
}
