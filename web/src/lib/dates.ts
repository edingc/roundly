/**
 * Dates rendered with an abbreviated month.
 *
 * One helper rather than a `toLocaleDateString` call at each site, because the
 * period after the abbreviation is the kind of detail that goes missing from
 * whichever screen was written last.
 */

/**
 * Renders a date as "Aug. 23, 2026".
 *
 * The period is appended rather than baked into a table of month names, so the
 * date still reads correctly in the viewer's own locale. It goes on only where
 * the month was actually shortened: May abbreviates to itself and takes no
 * period, and plenty of locales either spell the month out or punctuate it
 * themselves already.
 */
export function formatShortDate(date: Date): string {
  const parts = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).formatToParts(date)
  const full = new Intl.DateTimeFormat(undefined, { month: 'long' }).format(date)

  return parts
    .map((part) => (part.type === 'month' && isAbbreviated(part.value, full) ? `${part.value}.` : part.value))
    .join('')
}

/**
 * Whether a short month name is an abbreviation still wanting its period.
 *
 * Three things it declines to punctuate: a month that was never shortened, one
 * the locale already ended with a period, and a locale that renders the month
 * as a number rather than a name.
 */
function isAbbreviated(short: string, full: string): boolean {
  return short !== full && !short.endsWith('.') && /\p{L}$/u.test(short)
}
