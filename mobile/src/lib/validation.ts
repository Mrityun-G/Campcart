/**
 * Client-side validation that mirrors the server's rules (backend/app/schemas.py). The server is
 * the authority; these only give instant, field-level feedback.
 */
import type { University } from './types'

export type RegistrationForm = {
  university_id: string
  email: string
  full_name: string
  password: string
  confirm_password: string
  department_id: string
  registration_number: string
  academic_year: number | null
  semester: string
  phone: string
  account_role: 'buyer' | 'seller' | 'both'
}

export const EMPTY_REGISTRATION: RegistrationForm = {
  university_id: '',
  email: '',
  full_name: '',
  password: '',
  confirm_password: '',
  department_id: '',
  registration_number: '',
  academic_year: null,
  semester: '',
  phone: '',
  account_role: 'both',
}

/** Mirrors backend domain_allowed(): exact domain or a subdomain of it (cs.uni.edu for uni.edu). */
export function emailMatchesDomains(email: string, domains: string[]): boolean {
  const domain = email.trim().toLowerCase().split('@').pop() ?? ''
  return domains.some((d) => domain === d || domain.endsWith(`.${d}`))
}

/** Same rules as the server (backend/app/schemas.py) so mistakes are caught before submitting. */
export function validateRegistrationStep(step: number, f: RegistrationForm, uni: University | undefined): Record<string, string> {
  const e: Record<string, string> = {}
  if (step === 0) {
    if (!uni) e.university_id = 'Choose your university'
    if (f.full_name.trim().length < 2) e.full_name = 'Enter your full name'
    const email = f.email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e.email = 'Enter a valid email address'
    else if (uni && !emailMatchesDomains(email, uni.email_domains))
      e.email = `Use your official ${uni.short_name ?? uni.name} email (${uni.email_domains.map((d) => '@' + d).join(', ')})`
    if (f.password.length < 8) e.password = 'At least 8 characters'
    else if (!/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) e.password = 'Use at least one letter and one number'
    if (f.confirm_password !== f.password) e.confirm_password = "Passwords don't match"
  }
  if (step === 1) {
    if (!f.department_id) e.department_id = 'Choose your department'
    if (f.registration_number.trim().length < 2) e.registration_number = 'Enter your registration / roll number'
    if (!f.academic_year) e.academic_year = 'Choose your year'
    if (f.semester && !(Number(f.semester) >= 1 && Number(f.semester) <= 16)) e.semester = 'Semester must be 1–16'
    if (f.phone && !/^\+?[0-9]{8,15}$/.test(f.phone.replace(/[\s()-]/g, ''))) e.phone = 'Enter a valid phone number'
  }
  return e
}


// ----------------------------------------------------------------------------- listings
export type ListingForm = {
  title: string
  category_id: string
  brand: string
  model: string
  description: string
  original_price: string
  selling_price: string
  is_negotiable: boolean
  condition: string
  purchase_date: string
  usage_duration: string
  reason_for_selling: string
  known_defects: string
  included_accessories: string
  warranty_info: string
  exchange_location: string
  contact_method: 'in_app' | 'phone' | 'email'
  ownership_confirmed: boolean
  defects_disclosed: boolean
}

export const EMPTY_LISTING: ListingForm = {
  title: '',
  category_id: '',
  brand: '',
  model: '',
  description: '',
  original_price: '',
  selling_price: '',
  is_negotiable: true,
  condition: '',
  purchase_date: '',
  usage_duration: '',
  reason_for_selling: '',
  known_defects: '',
  included_accessories: '',
  warranty_info: '',
  exchange_location: '',
  contact_method: 'in_app',
  ownership_confirmed: false,
  defects_disclosed: false,
}

function moneyError(v: string, label: string): string | null {
  const t = v.replace(/[₹,\s]/g, '')
  if (!t) return `Enter the ${label}`
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return 'Use numbers only, up to 2 decimals'
  const n = Number(t)
  if (n <= 0) return 'Must be more than ₹0'
  if (n > 10_000_000) return 'That amount is unrealistically large'
  return null
}

export function validateListing(f: ListingForm, today: Date = new Date()): Record<string, string> {
  const e: Record<string, string> = {}
  const title = f.title.trim()
  if (title.length < 3) e.title = 'At least 3 characters'
  else if (title.length > 120) e.title = 'At most 120 characters'
  if (!f.category_id) e.category_id = 'Choose a category'
  const d = f.description.trim()
  const words = d.match(/[A-Za-z]{2,}/g) ?? []
  if (d.length < 20) e.description = 'Describe the item in at least 20 characters'
  else if (words.length < 4 || new Set(words.map((w) => w.toLowerCase())).size < 3) e.description = 'Describe the item in a few real words'
  const op = moneyError(f.original_price, 'original price')
  if (op) e.original_price = op
  const sp = moneyError(f.selling_price, 'selling price')
  if (sp) e.selling_price = sp
  if (!f.condition) e.condition = 'Choose the condition'
  if (f.purchase_date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.purchase_date) || Number.isNaN(new Date(`${f.purchase_date}T00:00:00`).getTime())) e.purchase_date = 'Use the format YYYY-MM-DD'
    else if (new Date(`${f.purchase_date}T00:00:00`) > today) e.purchase_date = 'Cannot be in the future'
  }
  return e
}

/** Convert the form to the API body (ProductIn). Empty optional strings become null. */
export function listingBody(f: ListingForm) {
  const opt = (v: string) => (v.trim() ? v.trim() : null)
  return {
    title: f.title.trim(),
    category_id: f.category_id,
    brand: opt(f.brand),
    model: opt(f.model),
    description: f.description.trim(),
    original_price: Number(f.original_price.replace(/[₹,\s]/g, '')),
    selling_price: Number(f.selling_price.replace(/[₹,\s]/g, '')),
    is_negotiable: f.is_negotiable,
    condition: f.condition,
    purchase_date: opt(f.purchase_date),
    usage_duration: opt(f.usage_duration),
    reason_for_selling: opt(f.reason_for_selling),
    known_defects: opt(f.known_defects),
    included_accessories: opt(f.included_accessories),
    warranty_info: opt(f.warranty_info),
    exchange_location: opt(f.exchange_location),
    contact_method: f.contact_method,
    ownership_confirmed: f.ownership_confirmed,
    defects_disclosed: f.defects_disclosed,
  }
}

/** Exchange time must be in the future and include a timezone (ExchangeIn on the server). */
export function exchangeTimeError(when: Date | null, now: Date = new Date()): string | null {
  if (!when || Number.isNaN(when.getTime())) return 'Choose a date and time'
  if (when.getTime() <= now.getTime()) return 'Pick a time in the future'
  return null
}
