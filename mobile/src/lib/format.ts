/** Display formatting (en-IN). Pure functions — unit tested in __tests__/format.test.ts. */

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const inrPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function money(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return Number.isInteger(v) ? inr.format(v) : inrPaise.format(v)
}

export function count(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN').format(v)
}

const ACRONYMS: Record<string, string> = { otp: 'OTP', upi: 'UPI', id: 'ID', pdf: 'PDF' }

/** "changes_requested" → "Changes requested" */
export function humanize(v: string | null | undefined): string {
  if (!v) return '—'
  const words = v.replace(/[._-]+/g, ' ').trim().split(/\s+/)
  return words.map((w, i) => ACRONYMS[w.toLowerCase()] ?? (i === 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join(' ')
}

function toDate(v: string | Date): Date {
  if (v instanceof Date) return v
  // A bare date (YYYY-MM-DD) is a calendar day, not UTC midnight.
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v)
}

export function date(v: string | Date | null | undefined): string {
  if (!v) return '—'
  return toDate(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '—'
  return toDate(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}

export function time(v: string | Date | null | undefined): string {
  if (!v) return ''
  return toDate(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

export function relative(v: string | Date | null | undefined, now: Date = new Date()): string {
  if (!v) return '—'
  const d = toDate(v)
  const s = Math.round((now.getTime() - d.getTime()) / 1000)
  const future = s < 0
  const a = Math.abs(s)
  const fmt = (n: number, unit: string) => (future ? `in ${n}${unit}` : `${n}${unit} ago`)
  if (a < 45) return future ? 'in a moment' : 'just now'
  if (a < 3600) return fmt(Math.round(a / 60), 'm')
  if (a < 86400) return fmt(Math.round(a / 3600), 'h')
  if (a < 7 * 86400) return fmt(Math.round(a / 86400), 'd')
  return date(d)
}

export function initials(name: string | null | undefined): string {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

export function rating(avg: number | null | undefined, n: number): string {
  return avg && n ? `${avg.toFixed(1)} (${n})` : 'New seller'
}

/** Parse a rupee amount typed by a user. Accepts "1,500" / "₹1500.50". Returns null if invalid. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[₹,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  const n = Number(cleaned)
  return n > 0 ? n : null
}

/**
 * Client-side mirror of the server's offer rules (backend/app/routers/offers.py) so students get
 * instant feedback. The server re-checks everything; this only gates the Send button and shows a hint.
 *
 * - new offer:      0 < amount ≤ asking; fixed-price items must be offered at exactly the asking price
 * - seller counter: offered < amount ≤ asking
 * - buyer counter:  amount < seller's counter (and ≤ asking)
 */
export type OfferCheck =
  | { kind: 'new'; asking: number; negotiable: boolean }
  | { kind: 'seller_counter'; asking: number; offered: number }
  | { kind: 'buyer_counter'; asking: number; counter: number | null }

export function validateOffer(amount: number | null, c: OfferCheck): string | null {
  if (amount === null) return 'Enter an amount in rupees'
  if (amount > c.asking) return `Must be at or below the asking price of ${money(c.asking)}`
  if (c.kind === 'new' && !c.negotiable && amount !== c.asking) return `Fixed price — offer exactly ${money(c.asking)}`
  if (c.kind === 'seller_counter' && amount <= c.offered) return `Must be higher than the buyer's ${money(c.offered)} — or accept it`
  if (c.kind === 'buyer_counter' && c.counter !== null && amount >= c.counter) return `Must be lower than the seller's ${money(c.counter)} — or accept it`
  return null
}

export function stars(n: number): string {
  return '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n))
}

export const MONTH = (iso: string) => toDate(iso).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
