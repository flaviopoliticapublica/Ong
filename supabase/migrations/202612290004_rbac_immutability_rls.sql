-- Papéis, imutabilidade de evidências, RLS e grants.

create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null check (role in ('operator', 'auditor', 'admin')),
  created_at timestamptz not null default now()
);

create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select r.role from public.user_roles r where r.user_id = auth.uid();
$$;

create or replace function public.prevent_evidence_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% é imutável: % não permitido', tg_table_name, tg_op using errcode = '42501';
end;
$$;

create trigger prevent_evidence_mutation
  before update or delete on public.pothole_detections
  for each row execute function public.prevent_evidence_mutation();
create trigger prevent_evidence_mutation
  before update or delete on public.resolution_evidences
  for each row execute function public.prevent_evidence_mutation();
-- TRUNCATE não dispara triggers de linha.
create trigger prevent_evidence_truncate
  before truncate on public.pothole_detections
  for each statement execute function public.prevent_evidence_mutation();
create trigger prevent_evidence_truncate
  before truncate on public.resolution_evidences
  for each statement execute function public.prevent_evidence_mutation();

alter table public.districts            enable row level security;
alter table public.sensitive_pois       enable row level security;
alter table public.pothole_clusters     enable row level security;
alter table public.pothole_detections   enable row level security;
alter table public.resolution_evidences enable row level security;
alter table public.user_roles           enable row level security;

revoke all on public.districts, public.sensitive_pois, public.pothole_clusters,
  public.pothole_detections, public.resolution_evidences, public.user_roles
  from public, anon, authenticated;
grant select on public.districts, public.sensitive_pois, public.pothole_clusters,
  public.pothole_detections, public.resolution_evidences, public.user_roles
  to authenticated;
revoke update, delete, truncate on public.pothole_detections, public.resolution_evidences
  from service_role;

create policy staff_read on public.districts for select to authenticated
  using (public.current_app_role() is not null);
create policy staff_read on public.sensitive_pois for select to authenticated
  using (public.current_app_role() is not null);
create policy staff_read on public.pothole_clusters for select to authenticated
  using (public.current_app_role() is not null);
create policy staff_read on public.pothole_detections for select to authenticated
  using (public.current_app_role() is not null);
create policy staff_read on public.resolution_evidences for select to authenticated
  using (public.current_app_role() is not null);
-- Papéis são geridos apenas pelo service_role (ou SQL Editor).
create policy own_or_admin_read on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.current_app_role() = 'admin');

revoke all on function public.current_app_role() from public, anon;
grant execute on function public.current_app_role() to authenticated, service_role;
revoke all on function public.prevent_evidence_mutation() from public, anon, authenticated;

-- Reafirma a exposição das RPCs.
revoke all on function public.ingest_pothole_detection(
  double precision, double precision, numeric, smallint, numeric, timestamptz, text, text, text)
  from public, anon, authenticated;
grant execute on function public.ingest_pothole_detection(
  double precision, double precision, numeric, smallint, numeric, timestamptz, text, text, text)
  to service_role;
