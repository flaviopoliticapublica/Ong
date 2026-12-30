-- Buckets privados e políticas de storage.objects.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('evidences-raw',   'evidences-raw',   false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('evidences-audit', 'evidences-audit', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy evidences_staff_read on storage.objects for select to authenticated
  using (
    bucket_id in ('evidences-raw', 'evidences-audit')
    and public.current_app_role() in ('operator', 'auditor', 'admin')
  );

create policy evidences_audit_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'evidences-audit'
    and public.current_app_role() in ('operator', 'admin')
    and array_length(storage.foldername(objects.name), 1) = 1
    and exists (select 1 from public.pothole_clusters c
                 where c.id::text = (storage.foldername(objects.name))[1])
  );

-- Nenhuma política de UPDATE/DELETE é criada. As restritivas abaixo garantem que
-- uma política permissiva genérica, criada depois, não libere estes buckets.
create policy evidences_no_update on storage.objects as restrictive for update to anon, authenticated
  using (bucket_id not in ('evidences-raw', 'evidences-audit'))
  with check (bucket_id not in ('evidences-raw', 'evidences-audit'));
create policy evidences_no_delete on storage.objects as restrictive for delete to anon, authenticated
  using (bucket_id not in ('evidences-raw', 'evidences-audit'));
