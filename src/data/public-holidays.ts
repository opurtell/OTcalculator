/**
 * ACT public holidays. A shift on one of these dates is `ph_2_5x` for all
 * hours (C9.14), and the rate carries past midnight under the ratchet.
 *
 * Source: the ACTAS Pay Tracker's `public-holidays.json`.
 *
 * **The list ends, and that is load-bearing.** `coversThrough` is the last date
 * it is known complete to. Past it the engine raises `beyond-holiday-data`
 * rather than quietly charging a weekday rate to what may be a 2.5× day (§3.7).
 * Extending the list means adding dates *and* moving the horizon.
 *
 * Generated from the Pay Tracker's rule-based list
 * (`lib/pay-engine/reference/public-holidays.ts`), so both apps price the same
 * days: every E10.3 holiday, the E10.3 substitute days, Easter Sunday, the
 * weekend-Anzac Monday and the ACTPS E10.4.1 day after Boxing Day.
 *
 * A weekend Christmas or Boxing Day is a public holiday on the day itself
 * *and* on its substitute weekday (ACT Holidays Act s3; Fair Work's ACT list).
 * Oscar confirmed both for Boxing Day 2026 (Sat 26 and Mon 28 December) on
 * 26 December 2026.
 */

import type { HolidayCalendar, IsoDate } from '../engine/types'

export interface HolidayEntry {
  date: IsoDate
  name: string
}

export const ACT_PUBLIC_HOLIDAYS: readonly HolidayEntry[] = [
  { date: '2024-12-25', name: 'Christmas Day' },
  { date: '2024-12-26', name: 'Boxing Day' },
  { date: '2024-12-27', name: 'Additional Christmas holiday (next business day after Boxing Day)' },
  { date: '2025-01-01', name: "New Year's Day" },
  { date: '2025-01-27', name: 'Australia Day' },
  { date: '2025-03-10', name: 'Canberra Day' },
  { date: '2025-04-18', name: 'Good Friday' },
  { date: '2025-04-19', name: 'Easter Saturday' },
  { date: '2025-04-20', name: 'Easter Sunday' },
  { date: '2025-04-21', name: 'Easter Monday' },
  { date: '2025-04-25', name: 'Anzac Day' },
  { date: '2025-06-02', name: 'Reconciliation Day' },
  { date: '2025-06-09', name: "King's Birthday" },
  { date: '2025-10-06', name: 'Labour Day' },
  { date: '2025-12-25', name: 'Christmas Day' },
  { date: '2025-12-26', name: 'Boxing Day' },
  { date: '2025-12-29', name: 'Additional Christmas holiday (next business day after Boxing Day)' },
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-01-26', name: 'Australia Day' },
  { date: '2026-03-09', name: 'Canberra Day' },
  { date: '2026-04-03', name: 'Good Friday' },
  { date: '2026-04-04', name: 'Easter Saturday' },
  { date: '2026-04-05', name: 'Easter Sunday' },
  { date: '2026-04-06', name: 'Easter Monday' },
  { date: '2026-04-25', name: 'Anzac Day' },
  { date: '2026-04-27', name: 'Anzac Day (additional Monday)' },
  { date: '2026-06-01', name: 'Reconciliation Day' },
  { date: '2026-06-08', name: "King's Birthday" },
  { date: '2026-10-05', name: 'Labour Day' },
  { date: '2026-12-25', name: 'Christmas Day' },
  { date: '2026-12-26', name: 'Boxing Day' },
  { date: '2026-12-28', name: 'Boxing Day (substitute)' },
  { date: '2026-12-29', name: 'Additional Christmas holiday (next business day after Boxing Day)' },
  { date: '2027-01-01', name: "New Year's Day" },
  { date: '2027-01-26', name: 'Australia Day' },
  { date: '2027-03-08', name: 'Canberra Day' },
  { date: '2027-03-26', name: 'Good Friday' },
  { date: '2027-03-27', name: 'Easter Saturday' },
  { date: '2027-03-28', name: 'Easter Sunday' },
  { date: '2027-03-29', name: 'Easter Monday' },
  { date: '2027-04-25', name: 'Anzac Day' },
  { date: '2027-04-26', name: 'Anzac Day (additional Monday)' },
  { date: '2027-05-31', name: 'Reconciliation Day' },
  { date: '2027-06-14', name: "King's Birthday" },
  { date: '2027-10-04', name: 'Labour Day' },
  { date: '2027-12-25', name: 'Christmas Day' },
  { date: '2027-12-26', name: 'Boxing Day' },
  { date: '2027-12-27', name: 'Christmas Day (substitute)' },
  { date: '2027-12-28', name: 'Boxing Day (substitute)' },
  { date: '2027-12-29', name: 'Additional Christmas holiday (next business day after Boxing Day)' },
]

/**
 * The horizon is the last listed holiday, not the end of that year: the
 * E10.4.1 day of 2027. Extend the list (from the Pay Tracker's generator) and
 * move this together.
 */
export const COVERS_THROUGH: IsoDate = '2027-12-29'

export const ACT_HOLIDAY_CALENDAR: HolidayCalendar = {
  dates: new Set(ACT_PUBLIC_HOLIDAYS.map((h) => h.date)),
  coversThrough: COVERS_THROUGH,
}

/** The holiday's name, for the breakdown line — `2.5× (Canberra Day)`. */
export function holidayNameFor(date: IsoDate): string | undefined {
  return ACT_PUBLIC_HOLIDAYS.find((h) => h.date === date)?.name
}
