-- @supabase-only
-- =====================================================================
-- CampCart — Supabase Storage buckets
--
-- Every bucket is PRIVATE. No storage.objects policies are granted to
-- anon/authenticated, so clients cannot list, read, overwrite or delete
-- objects directly. The backend (service role) is the only writer; it
-- validates type/size/ownership, randomises paths, strips image metadata
-- and hands out short-lived signed URLs for reading.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars',              'avatars',              false, 5242880,
     array['image/jpeg', 'image/png', 'image/webp']),
  ('product-media',        'product-media',        false, 52428800,
     array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']),
  ('transaction-evidence', 'transaction-evidence', false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('complaint-evidence',   'complaint-evidence',   false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('message-images',       'message-images',       false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp']),
  ('verification-docs',    'verification-docs',    false, 10485760,
     array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Defensive: make sure no permissive policy exists for client roles on these buckets.
do $$
declare pol record;
begin
  for pol in
    select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname like 'campcart_%'
  loop
    execute format('drop policy %I on storage.objects', pol.policyname);
  end loop;
end $$;
