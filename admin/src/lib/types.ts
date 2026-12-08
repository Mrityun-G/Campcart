/** Response shapes of the CampCart admin API (mirrors backend/app/routers/admin_*.py). */

export type Permission =
  | 'students.read'
  | 'students.verify'
  | 'students.moderate'
  | 'products.review'
  | 'offers.read'
  | 'transactions.read'
  | 'transactions.resolve'
  | 'complaints.manage'
  | 'audit.read'
  | 'universities.manage'
  | 'settings.manage'
  | 'admins.manage'

export const ALL_PERMISSIONS: Permission[] = [
  'students.read',
  'students.verify',
  'students.moderate',
  'products.review',
  'offers.read',
  'transactions.read',
  'transactions.resolve',
  'complaints.manage',
  'audit.read',
  'universities.manage',
  'settings.manage',
  'admins.manage',
]

export type AdminRole = 'super_admin' | 'moderator' | 'support'

export const ROLE_DEFAULTS: Record<AdminRole, Permission[]> = {
  super_admin: ALL_PERMISSIONS,
  moderator: [
    'students.read',
    'students.verify',
    'students.moderate',
    'products.review',
    'offers.read',
    'transactions.read',
    'transactions.resolve',
    'complaints.manage',
    'audit.read',
  ],
  support: ['students.read', 'offers.read', 'transactions.read', 'complaints.manage'],
}

export type Admin = {
  id: string
  email: string
  full_name: string
  role: AdminRole
  university_id: string | null
  permissions: Permission[]
  mfa_enabled: boolean
  last_login_at: string | null
  is_active?: boolean
  created_at?: string
}

export type LoginResponse = { access_token: string; refresh_token: string; admin: Admin }

export type SeriesPoint = { date: string; value: number }

export type Dashboard = {
  generated_at: string
  scope_university_id: string | null
  metrics: {
    students_total: number
    students_verified: number
    students_pending: number
    students_suspended: number
    students_blocked: number
    sellers_total: number
    buyers_total: number
    listings_active: number
    listings_pending: number
    listings_approved_all_time: number
    listings_rejected: number
    listings_reserved: number
    listings_sold: number
    offers_active: number
    negotiations_active: number
    transactions_total: number
    transactions_live: number
    transactions_completed: number
    transactions_cancelled: number
    transactions_disputed: number
    confirmed_value: number | null
    reported_users: number
    reported_products: number
    complaints_pending: number
  }
  charts: {
    registrations: SeriesPoint[]
    listings: SeriesPoint[]
    buyer_activity: SeriesPoint[]
    seller_activity: SeriesPoint[]
    transaction_volume: SeriesPoint[]
    completed_sales: SeriesPoint[]
    reports: SeriesPoint[]
    categories: { name: string; value: number }[]
  }
}

export type StudentStatus = 'pending_verification' | 'verified' | 'rejected' | 'suspended' | 'blocked'

export type StudentRow = {
  id: string
  full_name: string
  email: string
  registration_number: string | null
  university: string
  department: string | null
  academic_year: number | null
  semester: number | null
  roles: string[]
  status: StudentStatus
  status_reason: string | null
  email_verified: boolean
  created_at: string
  last_login_at: string | null
  rating_avg: number | null
  completed_count: number
}

export type StudentDetail = StudentRow & {
  phone: string | null
  avatar_url: string | null
  verified_at: string | null
  verifications: {
    id: string
    kind: string
    status: string
    method: string | null
    notes: string | null
    document_url: string | null
    created_at: string
    reviewed_at: string | null
  }[]
  listing_count: number
  listings_by_status: Record<string, number>
  purchase_count: number
  sale_count: number
  reports_filed: number
  complaints: ComplaintMini[]
}

export type ComplaintMini = {
  id: string
  subject_type: string
  category: string
  status: string
  severity: string
  created_at?: string
  report_count?: number
}

export type AuditRow = {
  id: number
  actor_id: string | null
  actor_role: string
  actor_name?: string | null
  action: string
  entity_type: string | null
  entity_id: string | null
  severity: string
  reason: string | null
  metadata: Record<string, unknown> | null
  ip_address: string | null
  created_at: string
}

export type PublicStudent = {
  id: string
  full_name: string
  department: string | null
  academic_year: number | null
  university: string
  verified: boolean
  avatar_url: string | null
  rating_avg: number | null
  rating_count: number
  completed_count: number
}

export type ProductCard = {
  id: string
  title: string
  brand: string | null
  category: { slug: string; name: string }
  condition: string
  selling_price: number
  original_price: number | null
  discount_pct: number
  is_negotiable: boolean
  status: string
  thumb_url: string | null
  listed_at: string
  seller: PublicStudent
}

export type AdminProductRow = ProductCard & {
  submitted_at: string | null
  is_flagged: boolean
  seller_email: string
  media_count: number
  video_count: number
}

export type Media = {
  id: string
  kind: 'image' | 'video'
  angle: string | null
  mime_type: string
  url: string | null
  thumb_url: string | null
  width: number | null
  height: number | null
  size_bytes: number | null
}

export type ProductReview = ProductCard & {
  model: string | null
  description: string
  purchase_date: string | null
  age_months: number | null
  usage_duration: string | null
  reason_for_selling: string | null
  known_defects: string | null
  included_accessories: string | null
  warranty_info: string | null
  exchange_location: string | null
  contact_method: string | null
  approved_at: string | null
  expires_at: string | null
  media: Media[]
  review_note: string | null
  view_count: number
  ownership_confirmed: boolean
  defects_disclosed: boolean
  submitted_at: string | null
  created_at: string
  updated_at: string
  is_flagged: boolean
  seller_details: {
    id: string
    full_name: string
    email: string
    registration_number: string | null
    department: string | null
    academic_year: number | null
    status: StudentStatus
    verified_at: string | null
    rating_avg: number | null
    completed_count: number
    listings_by_status: Record<string, number>
    other_flagged_listings: number
  }
  approval_history: {
    action: string
    actor_role: string
    actor_name: string | null
    reason: string | null
    from_status: string | null
    to_status: string | null
    created_at: string
  }[]
  complaints: ComplaintMini[]
}

export type MiniProduct = {
  id: string
  title: string
  status: string
  selling_price: number
  is_negotiable: boolean
  thumb_url: string | null
}

export type Offer = {
  id: string
  product: MiniProduct
  buyer: PublicStudent
  seller: PublicStudent
  asking_price: number
  offered_amount: number
  counter_amount: number | null
  agreed_amount: number | null
  current_amount: number
  status: string
  awaiting: 'buyer' | 'seller' | null
  round: number
  message: string | null
  expires_at: string | null
  closed_reason: string | null
  created_at: string
  updated_at: string
  transaction_id: string | null
  history?: { id: string; actor_role: string; action: string; amount: number | null; note: string | null; created_at: string }[]
}

export type Transaction = {
  id: string
  status: string
  agreed_amount: number
  currency: string
  payment_method: string | null
  product: MiniProduct
  offer_id: string
  buyer: PublicStudent
  seller: PublicStudent
  exchange: { location: string | null; time: string | null; proposed_by: string | null; confirmed_at: string | null }
  seller_confirmed_at: string | null
  buyer_confirmed_at: string | null
  accepted_at: string | null
  completed_at: string | null
  cancelled_at: string | null
  cancellation_reason: string | null
  dispute_status: string
  created_at: string
  updated_at: string
}

export type TransactionDetail = Transaction & {
  events: {
    id: string
    actor_role: string
    event_type: string
    from_status: string | null
    to_status: string | null
    note: string | null
    data: Record<string, unknown> | null
    created_at: string
  }[]
  payments: {
    id: string
    method: string
    amount: number
    status: string
    provider_verified: boolean
    buyer_confirmed_at: string | null
    seller_confirmed_at: string | null
    note: string | null
  }[]
  buyer_email: string
  seller_email: string
  evidence: { id: string; url: string | null; mime_type: string; note: string | null; uploaded_by: string; sha256: string; created_at: string }[]
  negotiation: { actor_role: string; action: string; amount: number | null; note: string | null; created_at: string }[]
  complaints: ComplaintMini[]
  conversation_id: string | null
  can_view_conversation: boolean
}

export type ComplaintRow = {
  id: string
  subject_type: string
  subject_id: string
  category: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  status: string
  report_count: number
  assigned_admin: string | null
  assigned_admin_id: string | null
  action_taken: string | null
  resolution: string | null
  resolution_reason: string | null
  created_at: string
  updated_at: string
  resolved_at: string | null
}

export type ComplaintDetail = ComplaintRow & {
  subject: { type: string; id: string; title: string; status?: string; conversation_id?: string; [k: string]: unknown }
  reports: {
    id: string
    reason: string
    description: string
    status: string
    reporter: { id: string; full_name: string; email: string }
    created_at: string
  }[]
  evidence: { id: string; url: string | null; mime_type: string; note: string | null; from: string; sha256: string; created_at: string }[]
  notes: { id: string; admin: string | null; note: string; created_at: string }[]
}

export type ConversationInvestigation = {
  conversation: { id: string; product_id: string; buyer: string; seller: string; is_locked: boolean }
  messages: { id: string; sender: 'buyer' | 'seller'; body: string | null; image_url: string | null; flags: string[]; deleted: boolean; created_at: string }[]
}

export type University = {
  id: string
  name: string
  short_name: string | null
  slug: string
  max_academic_year: number
  requires_admin_verification: boolean
  requires_registration_number: boolean
  verification_instructions: string | null
  is_active: boolean
  domains: { id: string; domain: string; is_active: boolean }[]
  departments: { id: string; name: string; code: string | null; is_active: boolean }[]
  student_counts: Record<string, number>
  created_at: string
}

export type Category = { id: string; slug: string; name: string; icon: string | null; sort_order: number; is_active: boolean }

export type Setting = { key: string; value: unknown; description: string | null; updated_at: string | null }

export type AdminNotification = {
  id: string
  type: string
  title: string
  body: string
  entity_type: string | null
  entity_id: string | null
  read: boolean
  created_at: string
}
