-- =====================================================================
-- CampCart — Row Level Security
--
-- Model:
--   * Every table has RLS enabled. Nothing is readable unless a policy allows it.
--   * The mobile/admin apps never write through PostgREST: all writes go through
--     the FastAPI backend (which connects as the table owner and enforces business
--     rules). INSERT/UPDATE/DELETE are revoked from anon/authenticated outright.
--   * SELECT policies mirror the API's visibility rules so that a student holding
--     their own Supabase JWT still cannot read other universities' data, other
--     people's offers/messages/transactions, or any admin-only record.
--   * Credentials, OTPs, sessions and settings are not readable by clients at all.
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

-- University of the calling student, only if they are verified and active.
create or replace function private.current_student_university() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.university_id
    from public.students s
   where s.id = (select auth.uid())
     and s.status = 'verified'
     and s.deleted_at is null
$$;

create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_users a where a.id = (select auth.uid()) and a.is_active)
$$;

create or replace function private.admin_has(perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admin_users a
     where a.id = (select auth.uid()) and a.is_active
       and (a.role = 'super_admin'
            or exists (select 1 from public.admin_permissions p where p.admin_id = a.id and p.permission = perm)))
$$;

revoke all on function private.current_student_university() from public;
revoke all on function private.is_admin() from public;
revoke all on function private.admin_has(text) from public;
grant execute on function private.current_student_university() to anon, authenticated;
grant execute on function private.is_admin() to anon, authenticated;
grant execute on function private.admin_has(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- All writes go through the API.
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
-- Backend-only tables are not readable by clients at all.
revoke all on public.user_sessions, public.auth_credentials, public.otp_codes, public.system_settings
  from anon, authenticated;

-- ---------------------------------------------------------------------
-- Reference data (needed by the registration screen before sign-in)
-- ---------------------------------------------------------------------
create policy universities_public_read on public.universities
  for select to anon, authenticated using (is_active);
create policy university_domains_public_read on public.university_domains
  for select to anon, authenticated using (is_active);
create policy departments_public_read on public.departments
  for select to anon, authenticated using (is_active);
create policy categories_public_read on public.categories
  for select to anon, authenticated using (is_active);

-- ---------------------------------------------------------------------
-- Students
-- ---------------------------------------------------------------------
create policy students_self_read on public.students
  for select to authenticated using (id = (select auth.uid()));
create policy students_admin_read on public.students
  for select to authenticated using ((select private.admin_has('students.read')));

create policy user_roles_self_read on public.user_roles
  for select to authenticated using (student_id = (select auth.uid()) or (select private.is_admin()));

create policy student_verifications_self_read on public.student_verifications
  for select to authenticated using (student_id = (select auth.uid()) or (select private.admin_has('students.read')));

-- ---------------------------------------------------------------------
-- Admin identity (admins only)
-- ---------------------------------------------------------------------
create policy admin_users_admin_read on public.admin_users
  for select to authenticated using (id = (select auth.uid()) or (select private.admin_has('admins.manage')));
create policy admin_permissions_admin_read on public.admin_permissions
  for select to authenticated using (admin_id = (select auth.uid()) or (select private.admin_has('admins.manage')));

-- ---------------------------------------------------------------------
-- Listings
-- ---------------------------------------------------------------------
-- Verified students see approved listings of their own university only.
create policy products_marketplace_read on public.products
  for select to authenticated using (
    deleted_at is null
    and status = 'approved'
    and university_id = (select private.current_student_university()));
-- Sellers always see their own listings (any status).
create policy products_owner_read on public.products
  for select to authenticated using (seller_id = (select auth.uid()));
-- A buyer keeps access to a listing they reserved/bought.
create policy products_buyer_read on public.products
  for select to authenticated using (
    status in ('reserved', 'sold')
    and exists (select 1 from public.transactions t
                 where t.product_id = products.id and t.buyer_id = (select auth.uid())));
create policy products_admin_read on public.products
  for select to authenticated using ((select private.admin_has('products.review')));

-- Media and approval history follow listing visibility (the subquery is itself RLS-filtered).
create policy product_media_read on public.product_media
  for select to authenticated using (
    deleted_at is null and exists (select 1 from public.products p where p.id = product_media.product_id));
create policy product_approvals_read on public.product_approvals
  for select to authenticated using (
    (select private.admin_has('products.review'))
    or exists (select 1 from public.products p
                where p.id = product_approvals.product_id and p.seller_id = (select auth.uid())));

create policy wishlists_self_read on public.wishlists
  for select to authenticated using (student_id = (select auth.uid()));
create policy buyer_preferences_self_read on public.buyer_preferences
  for select to authenticated using (buyer_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- Offers & transactions: participants (and authorised admins) only
-- ---------------------------------------------------------------------
create policy offers_participant_read on public.offers
  for select to authenticated using (
    buyer_id = (select auth.uid()) or seller_id = (select auth.uid())
    or (select private.admin_has('offers.read')));
create policy offer_history_read on public.offer_history
  for select to authenticated using (
    exists (select 1 from public.offers o where o.id = offer_history.offer_id));

create policy transactions_participant_read on public.transactions
  for select to authenticated using (
    buyer_id = (select auth.uid()) or seller_id = (select auth.uid())
    or (select private.admin_has('transactions.read')));
create policy transaction_events_read on public.transaction_events
  for select to authenticated using (
    exists (select 1 from public.transactions t where t.id = transaction_events.transaction_id));
create policy payment_records_read on public.payment_records
  for select to authenticated using (
    exists (select 1 from public.transactions t where t.id = payment_records.transaction_id));
create policy transaction_evidence_read on public.transaction_evidence
  for select to authenticated using (
    deleted_at is null
    and exists (select 1 from public.transactions t where t.id = transaction_evidence.transaction_id));

-- ---------------------------------------------------------------------
-- Messaging: conversation participants only (admins see conversations only via complaints in the API)
-- ---------------------------------------------------------------------
create policy conversation_participants_self_read on public.conversation_participants
  for select to authenticated using (student_id = (select auth.uid()));
create policy conversations_participant_read on public.conversations
  for select to authenticated using (
    exists (select 1 from public.conversation_participants cp
             where cp.conversation_id = conversations.id and cp.student_id = (select auth.uid())));
create policy messages_participant_read on public.messages
  for select to authenticated using (
    deleted_at is null
    and exists (select 1 from public.conversation_participants cp
                 where cp.conversation_id = messages.conversation_id and cp.student_id = (select auth.uid())));

create policy blocked_users_self_read on public.blocked_users
  for select to authenticated using (blocker_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- Reviews, reports, complaints
-- ---------------------------------------------------------------------
create policy reviews_party_read on public.reviews
  for select to authenticated using (
    reviewer_id = (select auth.uid()) or (reviewee_id = (select auth.uid()) and not is_hidden)
    or (select private.is_admin()));

create policy reports_self_read on public.reports
  for select to authenticated using (
    reporter_id = (select auth.uid()) or (select private.admin_has('complaints.manage')));

create policy complaints_admin_read on public.complaints
  for select to authenticated using ((select private.admin_has('complaints.manage')));
create policy complaint_notes_admin_read on public.complaint_notes
  for select to authenticated using ((select private.admin_has('complaints.manage')));
create policy complaint_evidence_read on public.complaint_evidence
  for select to authenticated using (
    uploaded_by_student = (select auth.uid()) or (select private.admin_has('complaints.manage')));

-- ---------------------------------------------------------------------
-- Notifications & devices
-- ---------------------------------------------------------------------
create policy notifications_self_read on public.notifications
  for select to authenticated using (
    student_id = (select auth.uid()) or (admin_audience and (select private.is_admin())));
create policy push_tokens_self_read on public.push_tokens
  for select to authenticated using (student_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- Audit log: readable only by admins holding audit.read; never writable by clients.
-- ---------------------------------------------------------------------
create policy audit_logs_admin_read on public.audit_logs
  for select to authenticated using ((select private.admin_has('audit.read')));

-- user_sessions, auth_credentials, otp_codes, system_settings: RLS on, no policies,
-- privileges revoked above => invisible to every client role.
