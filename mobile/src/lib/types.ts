/** Response shapes of the CampCart student API (backend/app/services/serializers.py). */

export type ISODate = string

export type StudentStatus = 'pending_verification' | 'verified' | 'rejected' | 'suspended' | 'blocked'
export type Role = 'buyer' | 'seller'
export type Condition = 'brand_new' | 'like_new' | 'good' | 'fair' | 'for_parts'
export type ProductStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'changes_requested'
  | 'suspended'
  | 'reserved'
  | 'sold'
  | 'expired'
  | 'archived'
export type OfferStatus = 'pending' | 'accepted' | 'rejected' | 'countered' | 'withdrawn' | 'expired' | 'completed'
export type TxStatus =
  | 'initiated'
  | 'awaiting_confirmation'
  | 'reserved'
  | 'exchange_scheduled'
  | 'handover_pending'
  | 'completed'
  | 'cancelled'
  | 'disputed'
  | 'refunded'
export type PaymentMethod = 'cash' | 'upi' | 'other_offline'
export type ContactMethod = 'in_app' | 'phone' | 'email'

export type Me = {
  id: string
  full_name: string
  email: string
  phone: string | null
  registration_number: string
  university: { id: string; name: string; short_name: string | null }
  department: { id: string; name: string } | null
  academic_year: number | null
  semester: number | null
  roles: Role[]
  status: StudentStatus
  status_reason: string | null
  email_verified: boolean
  verified_at: ISODate | null
  avatar_url: string | null
  created_at: ISODate
}

export type AuthResponse = { access_token: string; refresh_token: string; student: Me }

export type University = {
  id: string
  name: string
  short_name: string | null
  max_academic_year: number
  requires_registration_number: boolean
  verification_instructions: string | null
  email_domains: string[]
  departments: { id: string; name: string; code: string | null }[]
}

export type Category = { id: string; slug: string; name: string; icon: string | null }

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
  condition: Condition
  selling_price: number
  original_price: number | null
  discount_pct: number
  is_negotiable: boolean
  status: ProductStatus
  thumb_url: string | null
  listed_at: ISODate
  seller: PublicStudent
  wishlisted: boolean
}

export type Match = {
  score: number
  budget_fit: string
  price_difference: number | null
  condition_match: boolean
  keyword_match: boolean
  preference_id: string
  max_budget: number | null
}

export type MatchCard = ProductCard & { match: Match }

export type Media = {
  id: string
  kind: 'image' | 'video'
  angle: string | null
  mime_type: string
  url: string | null
  thumb_url: string | null
  width: number | null
  height: number | null
  size_bytes: number
}

export type ProductDetail = ProductCard & {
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
  contact_method: ContactMethod
  availability: string
  verified_listing: boolean
  approved_at: ISODate | null
  expires_at: ISODate | null
  media: Media[]
  // owner-only
  category_id?: string
  review_note?: string | null
  view_count?: number
  ownership_confirmed?: boolean
  defects_disclosed?: boolean
  submitted_at?: ISODate | null
  created_at?: ISODate
  updated_at?: ISODate
  viewer?: { is_owner: boolean; open_offer_id: string | null; conversation_id: string | null; can_offer: boolean }
  approval_history?: { action: string; actor_role: string; reason: string | null; from_status: string; to_status: string; created_at: ISODate }[]
}

export type MyListing = ProductCard & { review_note: string | null; open_offers: number; updated_at: ISODate; view_count: number }

export type HomeFeed = {
  categories: Category[]
  recent: ProductCard[]
  trending: ProductCard[]
  deals: ProductCard[]
  recommended: ProductCard[]
  near_budget: MatchCard[]
  verified_sellers: PublicStudent[]
  has_preferences: boolean
}

export type MiniProduct = { id: string; title: string; status: ProductStatus; selling_price: number; is_negotiable?: boolean; thumb_url: string | null }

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
  status: OfferStatus
  awaiting: 'seller' | 'buyer' | null
  round: number
  message: string | null
  expires_at: ISODate | null
  closed_reason: string | null
  created_at: ISODate
  updated_at: ISODate
  transaction_id: string | null
  viewer_role: 'buyer' | 'seller'
  can: { accept: boolean; reject: boolean; counter: boolean; withdraw: boolean }
  history?: { id: string; actor_role: string; action: string; amount: number | null; note: string | null; created_at: ISODate }[]
}

export type Transaction = {
  id: string
  status: TxStatus
  agreed_amount: number
  currency: string
  payment_method: PaymentMethod | null
  product: MiniProduct
  offer_id: string
  buyer: PublicStudent
  seller: PublicStudent
  exchange: { location: string | null; time: ISODate | null; proposed_by: string | null; confirmed_at: ISODate | null }
  seller_confirmed_at: ISODate | null
  buyer_confirmed_at: ISODate | null
  accepted_at: ISODate | null
  completed_at: ISODate | null
  cancelled_at: ISODate | null
  cancellation_reason: string | null
  dispute_status: 'none' | 'open' | 'resolved'
  created_at: ISODate
  updated_at: ISODate
  viewer_role: 'buyer' | 'seller'
  can: {
    propose_exchange: boolean
    confirm_exchange: boolean
    confirm_handover: boolean
    confirm_receipt: boolean
    cancel: boolean
    dispute: boolean
    review: boolean
  }
  counterpart_contact: { phone?: string; email?: string } | null
  events?: { id: string; actor_role: string; event_type: string; from_status: string | null; to_status: string | null; note: string | null; created_at: ISODate }[]
  payments?: { id: string; method: string; amount: number; status: string; provider_verified: boolean; note: string | null }[]
}

export type Conversation = {
  id: string
  product: { id: string; title: string; status: ProductStatus; thumb_url: string | null; selling_price: number }
  other: PublicStudent
  my_role: 'buyer' | 'seller'
  last_message: { body: string; mine: boolean; created_at: ISODate } | null
  unread: number
  is_locked: boolean
}

export type ConversationDetail = Omit<Conversation, 'last_message' | 'unread'> & { blocked: boolean; safety_tips: string[] }

export type Message = {
  id: string
  sender_id: string
  mine: boolean
  body: string | null
  image_url: string | null
  flags: { code: string; label: string }[]
  created_at: ISODate
}

export type Notification = {
  id: string
  type: string
  title: string
  body: string
  entity_type: string | null
  entity_id: string | null
  read: boolean
  created_at: ISODate
}

export type VerificationStatus = {
  status: StudentStatus
  status_reason: string | null
  email_verified: boolean
  instructions: string | null
  steps: { kind: string; status: string; method: string; has_document: boolean; notes: string | null; created_at: ISODate; reviewed_at: ISODate | null }[]
}

export type SellerOverview = {
  total_listings: number
  active: number
  awaiting_approval: number
  rejected: number
  drafts: number
  reserved: number
  sold: number
  by_status: Record<string, number>
  offers_received: number
  offers_awaiting_response: number
  pending_negotiations: number
  confirmed_deals: number
  completed_sales: number
  total_sale_value: number
  currency: string
}

export type Sale = { transaction_id: string; product_title: string; amount: number; payment_method: string | null; buyer: string; completed_at: ISODate }

export type Preference = {
  id: string
  category: { id: string; slug: string; name: string } | null
  keywords: string | null
  min_budget: number | null
  max_budget: number
  conditions: Condition[]
  notify: boolean
  is_active: boolean
  created_at: ISODate
}

export type Profile = PublicStudent & {
  member_since: ISODate
  blocked_by_me: boolean
  recent_reviews: { id: string; rating: number; comment: string | null; created_at: ISODate; reviewer: string }[]
}

export type Review = { id: string; rating: number; comment: string | null; created_at: ISODate; reviewer: { id: string; full_name: string }; as: 'buyer' | 'seller' }

export type MyReport = {
  id: string
  target_type: string
  target_id: string
  reason: string
  description: string
  status: string
  resolution: string | null
  awaiting_evidence: boolean
  created_at: ISODate
}

export const CONDITIONS: { value: Condition; label: string; hint: string }[] = [
  { value: 'brand_new', label: 'Brand new', hint: 'Unused, in original packaging' },
  { value: 'like_new', label: 'Like new', hint: 'Used briefly, no visible wear' },
  { value: 'good', label: 'Good', hint: 'Normal signs of use, works fully' },
  { value: 'fair', label: 'Fair', hint: 'Visible wear or minor issues' },
  { value: 'for_parts', label: 'For parts', hint: 'Not fully working' },
]

export const REPORT_REASONS = [
  ['fake_product', 'Fake or counterfeit item'],
  ['incorrect_description', 'Item not as described'],
  ['damaged_product', 'Damaged item'],
  ['fraudulent_seller', 'Fraudulent seller'],
  ['fraudulent_buyer', 'Fraudulent buyer'],
  ['harassment', 'Harassment or abuse'],
  ['fake_payment_proof', 'Fake payment proof'],
  ['suspicious_activity', 'Suspicious activity'],
  ['policy_violation', 'Breaks marketplace rules'],
  ['other', 'Something else'],
] as const

export const DISPUTE_REASONS = REPORT_REASONS.filter(([v]) => v !== 'suspicious_activity' && v !== 'policy_violation')

export const MEDIA_ANGLES = ['front', 'back', 'side', 'closeup', 'damage', 'accessories', 'packaging', 'demo', 'working', 'defects', 'testing', 'other'] as const
