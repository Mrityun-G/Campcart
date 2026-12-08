-- =====================================================================
-- CampCart — core schema
-- University-exclusive student marketplace.
-- Conventions: uuid PKs, timestamptz, text+CHECK instead of enums
-- (easier to evolve), money as numeric(12,2) in INR.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Universities & academic structure
-- ---------------------------------------------------------------------
create table public.universities (
  id                           uuid primary key default gen_random_uuid(),
  name                         text not null check (char_length(name) between 2 and 160),
  short_name                   text,
  slug                         text not null unique check (slug ~ '^[a-z0-9-]{2,64}$'),
  max_academic_year            smallint not null default 4 check (max_academic_year between 1 and 8),
  requires_admin_verification  boolean not null default true,
  requires_registration_number boolean not null default true,
  verification_instructions    text,
  is_active                    boolean not null default true,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now()
);

create table public.university_domains (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities(id) on delete cascade,
  domain        text not null unique
                check (domain = lower(domain) and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index university_domains_university_idx on public.university_domains (university_id);

create table public.departments (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities(id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 120),
  code          text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (university_id, name)
);

-- ---------------------------------------------------------------------
-- Administrators (separate identity space from students)
-- ---------------------------------------------------------------------
create table public.admin_users (
  id              uuid primary key default gen_random_uuid(),
  email           text not null unique check (email = lower(email)),
  full_name       text not null,
  role            text not null default 'moderator'
                  check (role in ('super_admin', 'moderator', 'support')),
  university_id   uuid references public.universities(id),   -- null = all universities
  is_active       boolean not null default true,
  mfa_enabled     boolean not null default false,
  mfa_secret_enc  text,                                       -- Fernet-encrypted TOTP secret
  last_login_at   timestamptz,
  created_by      uuid references public.admin_users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (not mfa_enabled or mfa_secret_enc is not null)
);

create table public.admin_permissions (
  admin_id    uuid not null references public.admin_users(id) on delete cascade,
  permission  text not null check (permission in (
                'students.read', 'students.verify', 'students.moderate',
                'products.review', 'offers.read',
                'transactions.read', 'transactions.resolve',
                'complaints.manage', 'audit.read',
                'universities.manage', 'settings.manage', 'admins.manage')),
  granted_by  uuid references public.admin_users(id),
  granted_at  timestamptz not null default now(),
  primary key (admin_id, permission)
);

-- ---------------------------------------------------------------------
-- Students
-- ---------------------------------------------------------------------
create table public.students (
  id                  uuid primary key default gen_random_uuid(),   -- = auth.users.id on Supabase
  university_id       uuid not null references public.universities(id),
  department_id       uuid references public.departments(id),
  full_name           text not null check (char_length(full_name) between 2 and 120),
  email               text not null unique check (email = lower(email)),
  registration_number text not null check (char_length(registration_number) between 2 and 40),
  academic_year       smallint not null check (academic_year between 1 and 8),
  semester            smallint check (semester between 1 and 16),
  phone               text check (phone is null or phone ~ '^\+?[0-9]{8,15}$'),
  avatar_path         text,
  status              text not null default 'pending_verification'
                      check (status in ('pending_verification', 'verified', 'rejected', 'suspended', 'blocked')),
  status_reason       text,
  email_verified_at   timestamptz,
  verified_at         timestamptz,
  verified_by         uuid references public.admin_users(id),
  last_login_at       timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  unique (university_id, registration_number),
  check (status <> 'verified' or email_verified_at is not null)
);
create index students_university_status_idx on public.students (university_id, status);
create index students_created_idx on public.students (created_at);

create table public.user_roles (
  student_id uuid not null references public.students(id) on delete cascade,
  role       text not null check (role in ('buyer', 'seller')),
  granted_at timestamptz not null default now(),
  primary key (student_id, role)
);

create table public.student_verifications (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null references public.students(id) on delete cascade,
  kind          text not null check (kind in ('email', 'enrollment')),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  method        text check (method in ('otp', 'admin_review', 'auto_domain')),
  evidence_path text,
  notes         text,
  reviewed_by   uuid references public.admin_users(id),
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index student_verifications_student_idx on public.student_verifications (student_id, created_at desc);
create index student_verifications_pending_idx on public.student_verifications (status) where status = 'pending';

-- ---------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]{2,48}$'),
  name        text not null,
  icon        text,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.products (
  id                   uuid primary key default gen_random_uuid(),
  seller_id            uuid not null references public.students(id),
  university_id        uuid not null references public.universities(id),
  category_id          uuid not null references public.categories(id),
  title                text not null check (char_length(title) between 3 and 120),
  brand                text check (brand is null or char_length(brand) <= 60),
  model                text check (model is null or char_length(model) <= 80),
  description          text not null check (char_length(description) between 20 and 4000),
  original_price       numeric(12,2) not null check (original_price > 0),
  selling_price        numeric(12,2) not null check (selling_price > 0),
  is_negotiable        boolean not null default true,
  condition            text not null check (condition in ('brand_new', 'like_new', 'good', 'fair', 'for_parts')),
  purchase_date        date,
  usage_duration       text,
  reason_for_selling   text,
  known_defects        text,
  included_accessories text,
  warranty_info        text,
  exchange_location    text,
  contact_method       text not null default 'in_app' check (contact_method in ('in_app', 'phone', 'email')),
  ownership_confirmed  boolean not null default false,
  defects_disclosed    boolean not null default false,
  status               text not null default 'draft' check (status in (
                         'draft', 'submitted', 'under_review', 'approved', 'rejected',
                         'changes_requested', 'suspended', 'reserved', 'sold', 'expired', 'archived')),
  review_note          text,
  is_flagged           boolean not null default false,
  submitted_at         timestamptz,
  approved_at          timestamptz,
  approved_by          uuid references public.admin_users(id),
  sold_at              timestamptz,
  expires_at           timestamptz,
  view_count           integer not null default 0,
  search_vector        tsvector generated always as (
                         setweight(to_tsvector('simple'::regconfig, coalesce(title, '')), 'A') ||
                         setweight(to_tsvector('simple'::regconfig, coalesce(brand, '') || ' ' || coalesce(model, '')), 'B') ||
                         setweight(to_tsvector('simple'::regconfig, coalesce(description, '')), 'C')
                       ) stored,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  deleted_at           timestamptz,
  -- A listing can only leave draft once the seller attested ownership and defect disclosure.
  constraint products_attestation_required
    check (status in ('draft', 'archived') or (ownership_confirmed and defects_disclosed))
);
create index products_feed_idx      on public.products (university_id, status, created_at desc) where deleted_at is null;
create index products_seller_idx    on public.products (seller_id, status);
create index products_category_idx  on public.products (category_id, status);
create index products_price_idx     on public.products (university_id, selling_price) where status = 'approved';
create index products_search_idx    on public.products using gin (search_vector);
create index products_review_queue  on public.products (submitted_at) where status in ('submitted', 'under_review');

create table public.product_media (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid not null references public.products(id) on delete cascade,
  kind         text not null check (kind in ('image', 'video')),
  angle        text not null default 'other' check (angle in (
                 'front', 'back', 'side', 'closeup', 'damage', 'accessories', 'packaging',
                 'demo', 'working', 'defects', 'testing', 'other')),
  storage_path text not null unique,
  thumb_path   text,
  mime_type    text not null,
  size_bytes   bigint not null check (size_bytes > 0),
  width        integer,
  height       integer,
  sha256       text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  sort_order   integer not null default 0,
  uploaded_by  uuid not null references public.students(id),
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index product_media_product_idx on public.product_media (product_id, sort_order) where deleted_at is null;

create table public.product_approvals (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  actor_id    uuid,
  actor_role  text not null check (actor_role in ('seller', 'admin', 'system')),
  action      text not null check (action in (
                'submitted', 'resubmitted', 'review_started', 'approved', 'rejected',
                'changes_requested', 'suspended', 'flagged', 'unflagged', 'reinstated', 'expired')),
  from_status text,
  to_status   text,
  reason      text,
  created_at  timestamptz not null default now(),
  check (action not in ('rejected', 'changes_requested', 'suspended', 'flagged') or char_length(coalesce(reason, '')) >= 5)
);
create index product_approvals_product_idx on public.product_approvals (product_id, created_at);

create table public.wishlists (
  student_id uuid not null references public.students(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (student_id, product_id)
);
create index wishlists_product_idx on public.wishlists (product_id, created_at);

create table public.buyer_preferences (
  id          uuid primary key default gen_random_uuid(),
  buyer_id    uuid not null references public.students(id) on delete cascade,
  category_id uuid references public.categories(id),
  keywords    text check (keywords is null or char_length(keywords) <= 120),
  min_budget  numeric(12,2) check (min_budget is null or min_budget >= 0),
  max_budget  numeric(12,2) not null check (max_budget > 0),
  conditions  text[] not null default '{}',
  notify      boolean not null default true,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (min_budget is null or min_budget <= max_budget),
  check (conditions <@ array['brand_new', 'like_new', 'good', 'fair', 'for_parts']::text[])
);
create index buyer_preferences_buyer_idx on public.buyer_preferences (buyer_id) where is_active;
create index buyer_preferences_category_idx on public.buyer_preferences (category_id) where is_active;

-- ---------------------------------------------------------------------
-- Offers & negotiation
-- status: pending   = awaiting the SELLER's response
--         countered = awaiting the BUYER's response
-- ---------------------------------------------------------------------
create table public.offers (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products(id),
  buyer_id       uuid not null references public.students(id),
  seller_id      uuid not null references public.students(id),
  asking_price   numeric(12,2) not null check (asking_price > 0),
  offered_amount numeric(12,2) not null check (offered_amount > 0),
  counter_amount numeric(12,2) check (counter_amount is null or counter_amount > 0),
  agreed_amount  numeric(12,2) check (agreed_amount is null or agreed_amount > 0),
  status         text not null default 'pending' check (status in (
                   'pending', 'accepted', 'rejected', 'countered', 'withdrawn', 'expired', 'completed')),
  message        text check (message is null or char_length(message) <= 500),
  round          smallint not null default 1 check (round between 1 and 50),
  expires_at     timestamptz not null,
  responded_at   timestamptz,
  closed_reason  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (buyer_id <> seller_id),
  check (status not in ('accepted', 'completed') or agreed_amount is not null)
);
create unique index offers_one_open_per_buyer on public.offers (product_id, buyer_id) where status in ('pending', 'countered');
create index offers_buyer_idx   on public.offers (buyer_id, updated_at desc);
create index offers_seller_idx  on public.offers (seller_id, updated_at desc);
create index offers_product_idx on public.offers (product_id, status);
create index offers_open_expiry on public.offers (expires_at) where status in ('pending', 'countered');

create table public.offer_history (
  id         uuid primary key default gen_random_uuid(),
  offer_id   uuid not null references public.offers(id) on delete cascade,
  actor_id   uuid,
  actor_role text not null check (actor_role in ('buyer', 'seller', 'system')),
  action     text not null check (action in (
               'created', 'countered', 'accepted', 'rejected', 'withdrawn', 'expired', 'completed', 'cancelled')),
  amount     numeric(12,2),
  note       text,
  created_at timestamptz not null default now()
);
create index offer_history_offer_idx on public.offer_history (offer_id, created_at);

-- ---------------------------------------------------------------------
-- Transactions (student-to-student, offline settlement — no escrow)
-- ---------------------------------------------------------------------
create table public.transactions (
  id                    uuid primary key default gen_random_uuid(),
  product_id            uuid not null references public.products(id),
  offer_id              uuid not null unique references public.offers(id),
  buyer_id              uuid not null references public.students(id),
  seller_id             uuid not null references public.students(id),
  university_id         uuid not null references public.universities(id),
  agreed_amount         numeric(12,2) not null check (agreed_amount > 0),
  currency              text not null default 'INR' check (currency = 'INR'),
  payment_method        text check (payment_method in ('cash', 'upi', 'other_offline')),
  status                text not null default 'initiated' check (status in (
                          'initiated', 'awaiting_confirmation', 'reserved', 'exchange_scheduled',
                          'handover_pending', 'completed', 'cancelled', 'disputed', 'refunded')),
  status_before_dispute text,
  exchange_location     text check (exchange_location is null or char_length(exchange_location) <= 200),
  exchange_time         timestamptz,
  exchange_proposed_by  uuid references public.students(id),
  exchange_confirmed_at timestamptz,
  seller_confirmed_at   timestamptz,   -- seller confirms handover
  buyer_confirmed_at    timestamptz,   -- buyer confirms receipt
  accepted_at           timestamptz not null default now(),
  completed_at          timestamptz,
  cancelled_at          timestamptz,
  cancelled_by          uuid,
  cancellation_reason   text,
  dispute_status        text not null default 'none' check (dispute_status in ('none', 'open', 'resolved')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (buyer_id <> seller_id),
  -- Completion is impossible without BOTH confirmations, regardless of who writes.
  constraint transactions_completion_requires_both
    check (status <> 'completed' or (buyer_confirmed_at is not null and seller_confirmed_at is not null and completed_at is not null)),
  constraint transactions_cancel_requires_reason
    check (status <> 'cancelled' or char_length(coalesce(cancellation_reason, '')) >= 3)
);
-- A product can be in at most one live (non-cancelled) transaction: prevents double sale.
create unique index transactions_one_live_per_product on public.transactions (product_id) where status not in ('cancelled', 'refunded');
create index transactions_buyer_idx  on public.transactions (buyer_id, updated_at desc);
create index transactions_seller_idx on public.transactions (seller_id, updated_at desc);
create index transactions_status_idx on public.transactions (university_id, status, created_at);

create table public.transaction_events (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  actor_id       uuid,
  actor_role     text not null check (actor_role in ('buyer', 'seller', 'admin', 'system')),
  event_type     text not null,
  from_status    text,
  to_status      text,
  note           text,
  data           jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
create index transaction_events_tx_idx on public.transaction_events (transaction_id, created_at);

create table public.payment_records (
  id                   uuid primary key default gen_random_uuid(),
  transaction_id       uuid not null references public.transactions(id) on delete cascade,
  method               text not null check (method in ('cash', 'upi', 'other_offline', 'provider')),
  amount               numeric(12,2) not null check (amount > 0),
  -- party_confirmed: both students said it was settled offline. Never treated as provider-verified.
  status               text not null default 'pending' check (status in ('pending', 'party_confirmed', 'provider_verified', 'failed')),
  buyer_confirmed_at   timestamptz,
  seller_confirmed_at  timestamptz,
  provider             text,
  provider_reference   text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (status <> 'provider_verified' or (provider is not null and provider_reference is not null)),
  check (status <> 'party_confirmed' or (buyer_confirmed_at is not null and seller_confirmed_at is not null))
);
create index payment_records_tx_idx on public.payment_records (transaction_id);

create table public.transaction_evidence (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  uploaded_by    uuid not null references public.students(id),
  storage_path   text not null unique,
  mime_type      text not null,
  size_bytes     bigint not null check (size_bytes > 0),
  sha256         text not null,
  note           text,
  created_at     timestamptz not null default now(),
  deleted_at     timestamptz
);
create index transaction_evidence_tx_idx on public.transaction_evidence (transaction_id);

-- ---------------------------------------------------------------------
-- Messaging
-- ---------------------------------------------------------------------
create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  university_id   uuid not null references public.universities(id),
  product_id      uuid not null references public.products(id),
  buyer_id        uuid not null references public.students(id),
  seller_id       uuid not null references public.students(id),
  is_locked       boolean not null default false,
  locked_reason   text,
  last_message_at timestamptz,
  created_at      timestamptz not null default now(),
  check (buyer_id <> seller_id),
  unique (product_id, buyer_id)
);
create index conversations_seller_idx on public.conversations (seller_id, last_message_at desc);
create index conversations_buyer_idx  on public.conversations (buyer_id, last_message_at desc);

create table public.conversation_participants (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  student_id      uuid not null references public.students(id) on delete cascade,
  role            text not null check (role in ('buyer', 'seller')),
  last_read_at    timestamptz,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, student_id)
);
create index conversation_participants_student_idx on public.conversation_participants (student_id);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references public.students(id),
  body            text check (body is null or char_length(body) between 1 and 2000),
  image_path      text,
  is_flagged      boolean not null default false,
  flag_reasons    text[] not null default '{}',
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  check (body is not null or image_path is not null)
);
create index messages_conversation_idx on public.messages (conversation_id, created_at desc);
create index messages_sender_recent_idx on public.messages (sender_id, created_at desc);

create table public.blocked_users (
  blocker_id uuid not null references public.students(id) on delete cascade,
  blocked_id uuid not null references public.students(id) on delete cascade,
  reason     text,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocked_users_blocked_idx on public.blocked_users (blocked_id);

-- ---------------------------------------------------------------------
-- Reviews
-- ---------------------------------------------------------------------
create table public.reviews (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id),
  reviewer_id    uuid not null references public.students(id),
  reviewee_id    uuid not null references public.students(id),
  rating         smallint not null check (rating between 1 and 5),
  comment        text check (comment is null or char_length(comment) <= 1000),
  is_hidden      boolean not null default false,
  hidden_reason  text,
  created_at     timestamptz not null default now(),
  unique (transaction_id, reviewer_id),
  check (reviewer_id <> reviewee_id)
);
create index reviews_reviewee_idx on public.reviews (reviewee_id, created_at desc);

-- ---------------------------------------------------------------------
-- Reports (student-filed) & complaints (admin cases)
-- ---------------------------------------------------------------------
create table public.complaints (
  id                uuid primary key default gen_random_uuid(),
  university_id     uuid references public.universities(id),
  subject_type      text not null check (subject_type in ('product', 'student', 'conversation', 'message', 'review', 'transaction')),
  subject_id        uuid not null,
  category          text not null check (category in (
                      'fake_product', 'incorrect_description', 'damaged_product', 'fraudulent_seller',
                      'fraudulent_buyer', 'harassment', 'fake_payment_proof', 'suspicious_activity',
                      'policy_violation', 'dispute', 'other')),
  severity          text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  status            text not null default 'open' check (status in (
                      'open', 'investigating', 'awaiting_evidence', 'action_taken', 'resolved', 'dismissed')),
  assigned_admin_id uuid references public.admin_users(id),
  report_count      integer not null default 0,
  action_taken      text,
  resolution        text check (resolution is null or resolution in ('upheld', 'not_upheld', 'duplicate', 'insufficient_evidence')),
  resolution_reason text,
  resolved_by       uuid references public.admin_users(id),
  resolved_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (status not in ('resolved', 'dismissed') or char_length(coalesce(resolution_reason, '')) >= 5)
);
create unique index complaints_one_open_per_subject on public.complaints (subject_type, subject_id)
  where status in ('open', 'investigating', 'awaiting_evidence', 'action_taken');
create index complaints_queue_idx on public.complaints (university_id, status, created_at);

create table public.reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  uuid not null references public.students(id),
  complaint_id uuid references public.complaints(id),
  target_type  text not null check (target_type in ('product', 'student', 'conversation', 'message', 'review', 'transaction')),
  target_id    uuid not null,
  reason       text not null check (reason in (
                 'fake_product', 'incorrect_description', 'damaged_product', 'fraudulent_seller',
                 'fraudulent_buyer', 'harassment', 'fake_payment_proof', 'suspicious_activity',
                 'policy_violation', 'dispute', 'other')),
  description  text not null check (char_length(description) between 10 and 2000),
  status       text not null default 'submitted' check (status in ('submitted', 'under_review', 'resolved', 'dismissed')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index reports_one_open_per_target on public.reports (reporter_id, target_type, target_id)
  where status in ('submitted', 'under_review');
create index reports_reporter_idx on public.reports (reporter_id, created_at desc);
create index reports_complaint_idx on public.reports (complaint_id);

create table public.complaint_evidence (
  id                   uuid primary key default gen_random_uuid(),
  complaint_id         uuid not null references public.complaints(id) on delete cascade,
  report_id            uuid references public.reports(id),
  uploaded_by_student  uuid references public.students(id),
  uploaded_by_admin    uuid references public.admin_users(id),
  storage_path         text not null unique,
  mime_type            text not null,
  size_bytes           bigint not null check (size_bytes > 0),
  sha256               text not null,
  note                 text,
  created_at           timestamptz not null default now(),
  check ((uploaded_by_student is not null) <> (uploaded_by_admin is not null))
);
create index complaint_evidence_complaint_idx on public.complaint_evidence (complaint_id);

create table public.complaint_notes (
  id           uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  admin_id     uuid not null references public.admin_users(id),
  note         text not null check (char_length(note) between 1 and 4000),
  created_at   timestamptz not null default now()
);
create index complaint_notes_complaint_idx on public.complaint_notes (complaint_id, created_at);

-- ---------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------
create table public.notifications (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid references public.students(id) on delete cascade,
  admin_audience boolean not null default false,
  university_id  uuid references public.universities(id),
  type           text not null,
  title          text not null,
  body           text not null,
  entity_type    text,
  entity_id      uuid,
  data           jsonb not null default '{}'::jsonb,
  read_at        timestamptz,
  created_at     timestamptz not null default now(),
  check ((student_id is not null) <> admin_audience)
);
create index notifications_student_idx on public.notifications (student_id, created_at desc) where student_id is not null;
create index notifications_student_unread_idx on public.notifications (student_id) where read_at is null and student_id is not null;
create index notifications_admin_idx on public.notifications (created_at desc) where admin_audience;

create table public.push_tokens (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.students(id) on delete cascade,
  token        text not null unique check (token ~ '^(ExponentPushToken|ExpoPushToken)\[.+\]$'),
  platform     text check (platform in ('ios', 'android', 'web')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index push_tokens_student_idx on public.push_tokens (student_id);

-- ---------------------------------------------------------------------
-- Audit log (append-only; enforced by trigger in the next migration)
-- ---------------------------------------------------------------------
create table public.audit_logs (
  id            bigint generated always as identity primary key,
  actor_id      uuid,
  actor_role    text not null check (actor_role in ('student', 'admin', 'system', 'anonymous')),
  action        text not null,
  entity_type   text,
  entity_id     text,
  university_id uuid,
  severity      text not null default 'info' check (severity in ('info', 'notice', 'warning', 'critical')),
  ip_address    inet,
  reason        text,
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_actor_idx   on public.audit_logs (actor_id, created_at desc);
create index audit_logs_entity_idx  on public.audit_logs (entity_type, entity_id, created_at desc);
create index audit_logs_action_idx  on public.audit_logs (action, created_at desc);

-- ---------------------------------------------------------------------
-- Sessions, credentials, OTP (backend-only tables; no client access)
-- ---------------------------------------------------------------------
create table public.user_sessions (
  id                 uuid primary key default gen_random_uuid(),
  principal_type     text not null check (principal_type in ('student', 'admin')),
  principal_id       uuid not null,
  refresh_token_hash text not null unique,
  ip_address         inet,
  created_at         timestamptz not null default now(),
  last_used_at       timestamptz not null default now(),
  expires_at         timestamptz not null,
  revoked_at         timestamptz,
  revoked_reason     text
);
create index user_sessions_principal_idx on public.user_sessions (principal_type, principal_id) where revoked_at is null;

-- Used only by the built-in "local" auth provider. With AUTH_PROVIDER=supabase,
-- credentials live in Supabase Auth (auth.users) and this table stays empty.
create table public.auth_credentials (
  id                  uuid primary key default gen_random_uuid(),
  principal_type      text not null check (principal_type in ('student', 'admin')),
  principal_id        uuid not null,
  email               text not null check (email = lower(email)),
  password_hash       text not null,
  password_changed_at timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  unique (principal_type, email),
  unique (principal_type, principal_id)
);

create table public.otp_codes (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  purpose     text not null check (purpose in ('verify_email', 'reset_password')),
  code_hash   text not null,
  attempts    integer not null default 0,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index otp_codes_lookup_idx on public.otp_codes (email, purpose, created_at desc);

create table public.system_settings (
  key         text primary key check (key ~ '^[a-z0-9_.]{2,64}$'),
  value       jsonb not null,
  description text,
  updated_by  uuid references public.admin_users(id),
  updated_at  timestamptz not null default now()
);
