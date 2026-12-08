const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const inrPrecise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const num = new Intl.NumberFormat('en-IN')
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 })
const dateFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const dayFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' })

export function money(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—'
  return Number.isInteger(v) ? inr.format(v) : inrPrecise.format(v)
}

export function count(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : num.format(v)
}

/** Auto-compact for stat tiles: 1,284 / 12.9K / 4.2L (Indian grouping). */
export function compactNumber(v: number): string {
  return Math.abs(v) < 10_000 ? num.format(v) : compact.format(v)
}

export function compactMoney(v: number): string {
  return '₹' + compactNumber(Math.round(v))
}

function toDate(v: string | Date): Date {
  // Date-only strings (YYYY-MM-DD) are calendar days, not instants: read them as local midnight.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  return new Date(v)
}

export function date(v: string | null | undefined): string {
  return v ? dateFmt.format(toDate(v)) : '—'
}

export function dateTime(v: string | null | undefined): string {
  return v ? dateTimeFmt.format(toDate(v)) : '—'
}

export function shortDay(v: string): string {
  return dayFmt.format(toDate(v))
}

export function relative(v: string | null | undefined, now: Date = new Date()): string {
  if (!v) return '—'
  const diff = (toDate(v).getTime() - now.getTime()) / 1000
  const abs = Math.abs(diff)
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day')
  return date(v)
}

const ACRONYMS: Record<string, string> = { otp: 'OTP', upi: 'UPI', mfa: 'MFA', id: 'ID', csv: 'CSV', url: 'URL' }

/** "pending_verification" -> "Pending verification", "otp" -> "OTP" */
export function humanize(v: string | null | undefined): string {
  if (!v) return '—'
  const s = v
    .replace(/[._]/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => ACRONYMS[w.toLowerCase()] ?? w)
    .join(' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}
