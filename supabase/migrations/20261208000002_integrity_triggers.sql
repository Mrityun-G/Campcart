-- =====================================================================
-- CampCart — integrity triggers
-- These make the core business rules hold even if a buggy or malicious
-- caller writes to the database directly. The API enforces the same
-- rules first; this is defence in depth.
--
-- The backend marks administrator write transactions with
--   select set_config('app.actor_role', 'admin', true);
-- (transaction-local). Nothing a student can reach sets it.
-- =====================================================================

-- ---------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'universities', 'admin_users', 'students', 'products', 'buyer_preferences', 'offers',
    'transactions', 'payment_records', 'complaints', 'reports', 'system_settings'
  ] loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Append-only history tables
-- ---------------------------------------------------------------------
create or replace function public.forbid_history_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end $$;

create trigger offer_history_append_only before update or delete on public.offer_history
  for each row execute function public.forbid_history_mutation();
create trigger transaction_events_append_only before update or delete on public.transaction_events
  for each row execute function public.forbid_history_mutation();
create trigger product_approvals_append_only before update or delete on public.product_approvals
  for each row execute function public.forbid_history_mutation();

-- Audit log: append-only. The only deletion path is the documented retention purge.
create or replace function public.audit_logs_immutable() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('app.audit_retention_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'audit_logs is append-only' using errcode = 'insufficient_privilege';
end $$;

create trigger audit_logs_no_update_delete before update or delete on public.audit_logs
  for each row execute function public.audit_logs_immutable();

create or replace function public.forbid_truncate() returns trigger
language plpgsql as $$
begin
  raise exception 'truncating % is not permitted', tg_table_name using errcode = 'insufficient_privilege';
end $$;

create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function public.forbid_truncate();

-- Retention purge (documented policy: keep at least 365 days; default 730).
create or replace function public.purge_audit_logs(retention_days integer) returns bigint
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if retention_days is null or retention_days < 365 then
    raise exception 'audit retention must be at least 365 days';
  end if;
  perform set_config('app.audit_retention_purge', 'on', true);
  delete from public.audit_logs where created_at < now() - make_interval(days => retention_days);
  get diagnostics n = row_count;
  perform set_config('app.audit_retention_purge', 'off', true);
  insert into public.audit_logs (actor_role, action, severity, metadata)
  values ('system', 'audit.retention_purge', 'notice',
          jsonb_build_object('deleted', n, 'retention_days', retention_days));
  return n;
end $$;
revoke all on function public.purge_audit_logs(integer) from public;

-- ---------------------------------------------------------------------
-- Listings: moderation outcomes are admin-only; sold/reserved need a transaction
-- ---------------------------------------------------------------------
create or replace function public.guard_product_status() returns trigger
language plpgsql as $$
declare
  actor text := coalesce(current_setting('app.actor_role', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'submitted') then
      raise exception 'new listings must start as draft or submitted' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status in ('under_review', 'rejected', 'changes_requested', 'suspended') and actor <> 'admin' then
      raise exception 'only administrators may set listing status %', new.status
        using errcode = 'insufficient_privilege';
    end if;
    -- reserved -> approved happens when a deal is cancelled; every other path needs an admin.
    if new.status = 'approved' and old.status <> 'reserved' and actor <> 'admin' then
      raise exception 'only administrators may approve listings' using errcode = 'insufficient_privilege';
    end if;
    if new.status = 'sold' and not exists (
         select 1 from public.transactions t where t.product_id = new.id and t.status = 'completed') then
      raise exception 'a listing can only be marked sold after a completed transaction'
        using errcode = 'check_violation';
    end if;
    if new.status = 'reserved' and not exists (
         select 1 from public.transactions t
          where t.product_id = new.id and t.status not in ('cancelled', 'refunded', 'completed')) then
      raise exception 'a listing can only be reserved by a live transaction' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

create trigger products_guard_status before insert or update on public.products
  for each row execute function public.guard_product_status();

-- ---------------------------------------------------------------------
-- Offers
-- ---------------------------------------------------------------------
create or replace function public.guard_offer() returns trigger
language plpgsql as $$
declare p public.products%rowtype;
begin
  if tg_op = 'INSERT' then
    select * into p from public.products where id = new.product_id;
    if p.id is null or p.seller_id <> new.seller_id then
      raise exception 'offer seller must own the listing' using errcode = 'check_violation';
    end if;
    if p.status <> 'approved' or p.deleted_at is not null then
      raise exception 'offers can only be made on approved listings' using errcode = 'check_violation';
    end if;
    if new.buyer_id = p.seller_id then
      raise exception 'sellers cannot make offers on their own listings' using errcode = 'check_violation';
    end if;
    if new.status <> 'pending' or new.agreed_amount is not null then
      raise exception 'offers must start pending' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if new.product_id <> old.product_id or new.buyer_id <> old.buyer_id
     or new.seller_id <> old.seller_id or new.asking_price <> old.asking_price then
    raise exception 'offer parties are immutable' using errcode = 'insufficient_privilege';
  end if;
  if old.agreed_amount is not null and new.agreed_amount is distinct from old.agreed_amount then
    raise exception 'an agreed amount cannot be changed' using errcode = 'insufficient_privilege';
  end if;
  if old.status in ('rejected', 'withdrawn', 'expired', 'completed') and new.status <> old.status then
    raise exception 'closed offers cannot be reopened' using errcode = 'check_violation';
  end if;
  if old.status = 'accepted' and new.status not in ('accepted', 'completed', 'withdrawn') then
    raise exception 'an accepted offer can only complete or be cancelled' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger offers_guard before insert or update on public.offers
  for each row execute function public.guard_offer();

-- ---------------------------------------------------------------------
-- Transactions: must mirror an accepted offer; amount/parties immutable
-- ---------------------------------------------------------------------
create or replace function public.guard_transaction() returns trigger
language plpgsql as $$
declare o public.offers%rowtype;
begin
  if tg_op = 'INSERT' then
    select * into o from public.offers where id = new.offer_id;
    if o.id is null or o.status <> 'accepted' or o.agreed_amount is null then
      raise exception 'a transaction requires an accepted offer' using errcode = 'check_violation';
    end if;
    if o.agreed_amount <> new.agreed_amount or o.buyer_id <> new.buyer_id
       or o.seller_id <> new.seller_id or o.product_id <> new.product_id then
      raise exception 'a transaction must match its accepted offer exactly' using errcode = 'check_violation';
    end if;
    if new.status not in ('initiated', 'reserved') or new.buyer_confirmed_at is not null
       or new.seller_confirmed_at is not null then
      raise exception 'transactions must start as initiated/reserved' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if new.agreed_amount <> old.agreed_amount or new.buyer_id <> old.buyer_id
     or new.seller_id <> old.seller_id or new.product_id <> old.product_id
     or new.offer_id <> old.offer_id or new.university_id <> old.university_id then
    raise exception 'transaction parties and agreed amount are immutable' using errcode = 'insufficient_privilege';
  end if;
  if old.status = 'completed' and new.status not in ('completed', 'refunded') then
    raise exception 'completed transactions cannot be reopened' using errcode = 'check_violation';
  end if;
  if old.status = 'cancelled' and new.status <> 'cancelled' then
    raise exception 'cancelled transactions cannot be reopened' using errcode = 'check_violation';
  end if;
  if new.status = 'refunded' and old.status <> 'refunded' and not exists (
       select 1 from public.payment_records p
        where p.transaction_id = new.id and p.status = 'provider_verified') then
    raise exception 'refunds require a provider-verified payment' using errcode = 'check_violation';
  end if;
  -- Once a confirmation is recorded it cannot be withdrawn or back-dated.
  if (old.buyer_confirmed_at is not null and new.buyer_confirmed_at is distinct from old.buyer_confirmed_at)
     or (old.seller_confirmed_at is not null and new.seller_confirmed_at is distinct from old.seller_confirmed_at) then
    raise exception 'handover confirmations are immutable' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger transactions_guard before insert or update on public.transactions
  for each row execute function public.guard_transaction();

-- payment_records amounts must equal the agreed amount; provider verification needs a provider.
create or replace function public.guard_payment_record() returns trigger
language plpgsql as $$
declare t public.transactions%rowtype;
begin
  select * into t from public.transactions where id = new.transaction_id;
  if new.amount <> t.agreed_amount then
    raise exception 'payment amount must equal the agreed amount' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.status = 'provider_verified' and new.status <> 'provider_verified' then
    raise exception 'provider-verified payments are immutable' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger payment_records_guard before insert or update on public.payment_records
  for each row execute function public.guard_payment_record();

-- ---------------------------------------------------------------------
-- Reviews: only participants, only after completion
-- ---------------------------------------------------------------------
create or replace function public.guard_review() returns trigger
language plpgsql as $$
declare t public.transactions%rowtype;
begin
  select * into t from public.transactions where id = new.transaction_id;
  if t.id is null or t.status <> 'completed' then
    raise exception 'reviews are only allowed after a completed transaction' using errcode = 'check_violation';
  end if;
  if not ((new.reviewer_id = t.buyer_id and new.reviewee_id = t.seller_id)
       or (new.reviewer_id = t.seller_id and new.reviewee_id = t.buyer_id)) then
    raise exception 'only the two transaction participants may review each other' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger reviews_guard before insert on public.reviews
  for each row execute function public.guard_review();

-- ---------------------------------------------------------------------
-- Messaging: sender must be a participant; locked conversations are read-only
-- ---------------------------------------------------------------------
create or replace function public.guard_message() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from public.conversation_participants cp
                  where cp.conversation_id = new.conversation_id and cp.student_id = new.sender_id) then
    raise exception 'sender is not a participant of this conversation' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.conversations c where c.id = new.conversation_id and c.is_locked) then
    raise exception 'conversation is locked' using errcode = 'check_violation';
  end if;
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  return new;
end $$;

create trigger messages_guard before insert on public.messages
  for each row execute function public.guard_message();

-- ---------------------------------------------------------------------
-- Evidence retention: nothing tied to an open dispute/complaint can be removed
-- ---------------------------------------------------------------------
create or replace function public.guard_transaction_evidence() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from public.transactions t
              where t.id = old.transaction_id and (t.dispute_status = 'open' or t.status = 'disputed')) then
    raise exception 'evidence attached to an open dispute cannot be removed' using errcode = 'insufficient_privilege';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger transaction_evidence_retention before delete on public.transaction_evidence
  for each row execute function public.guard_transaction_evidence();
create trigger transaction_evidence_soft_delete before update of deleted_at on public.transaction_evidence
  for each row when (new.deleted_at is not null and old.deleted_at is null)
  execute function public.guard_transaction_evidence();

create or replace function public.guard_complaint_evidence() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from public.complaints c
              where c.id = old.complaint_id and c.status not in ('resolved', 'dismissed')) then
    raise exception 'evidence attached to an active complaint cannot be removed' using errcode = 'insufficient_privilege';
  end if;
  return old;
end $$;

create trigger complaint_evidence_retention before delete on public.complaint_evidence
  for each row execute function public.guard_complaint_evidence();
