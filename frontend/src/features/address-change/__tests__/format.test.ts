import { formatAddress, formatDate, formatDateTime } from '@/features/address-change/format'

describe('formatDateTime', () => {
  test('formats as "Mon DD, YYYY hh:mm AM/PM"', () => {
    expect(formatDateTime('2026-03-05T15:07:00')).toMatch(/^Mar 05, 2026 03:07 PM$/i)
  })

  test('handles empty and invalid values', () => {
    expect(formatDateTime(null)).toBe('')
    expect(formatDateTime('not-a-date')).toBe('not-a-date')
  })
})

describe('formatAddress', () => {
  test('joins the present parts', () => {
    expect(formatAddress({ addressLineOne: '1 Main St', locality: 'Victoria', region: 'BC' })).toBe(
      '1 Main St, Victoria, BC',
    )
  })

  test('uses the BC standard form without the country', () => {
    expect(
      formatAddress({
        addressLineOne: '123 Main St',
        addressLineTwo: 'Unit 5',
        locality: 'Victoria',
        region: 'BC',
        postalCode: 'v8v 1a1',
        country: 'Canada',
      }),
    ).toBe('5-123 Main St, Victoria, BC V8V 1A1')
  })

  test('keeps a line two that is not a unit as its own segment', () => {
    expect(
      formatAddress({
        addressLineOne: '1 Main St',
        addressLineTwo: 'PO Box 9',
        locality: 'Victoria',
        region: 'BC',
        postalCode: 'V8V 1A1',
      }),
    ).toBe('1 Main St, PO Box 9, Victoria, BC V8V 1A1')
  })

  test('returns an empty string for missing addresses', () => {
    expect(formatAddress(null)).toBe('')
    expect(formatAddress(undefined)).toBe('')
  })
})

describe('formatDate', () => {
  test('formats date-only and ISO values', () => {
    expect(formatDate('2026-03-05')).toContain('2026')
    expect(formatDate('2026-03-05T10:00:00Z')).toContain('2026')
  })

  test('handles empty and invalid values', () => {
    expect(formatDate(null)).toBe('')
    expect(formatDate('not-a-date')).toBe('not-a-date')
  })
})
