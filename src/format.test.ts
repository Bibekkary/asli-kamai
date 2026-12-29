import { describe, expect, it } from 'vitest'
import { formatTime } from './format.ts'

describe('formatTime', () => {
  it('keeps English clock times in am and pm', () => {
    const iso = new Date(2026, 11, 29, 22, 0).toISOString()
    expect(formatTime(iso, 'en')).toBe('10:00 pm')
  })

  it('writes Hindi clock times with a day part and no English am or pm', () => {
    const night = new Date(2026, 11, 29, 22, 0).toISOString()
    const early = new Date(2026, 11, 30, 2, 0).toISOString()
    expect(formatTime(night, 'hi')).toBe('रात 10:00')
    expect(formatTime(early, 'hi')).toBe('रात 2:00')
    expect(formatTime(night, 'hi')).not.toMatch(/am|pm/i)
  })
})
