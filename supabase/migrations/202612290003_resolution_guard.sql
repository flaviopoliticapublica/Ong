-- Encerramento de cluster somente com foto de evidência a até 30 m.
set search_path = public, extensions;

create or replace function public.enforce_resolution_evidence()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'resolved' then
      raise exception 'cluster não pode ser criado já como resolved' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.status = 'resolved' and old.status is distinct from 'resolved' then
    -- old.geom: impede mover o cluster no mesmo UPDATE para burlar os 30 m.
    if not exists (
      select 1
        from public.resolution_evidences e
        join storage.objects o
          on o.bucket_id = 'evidences-audit' and o.name = e.storage_path
       where e.cluster_id = old.id
         and e.storage_path like old.id::text || '/%'
         and st_dwithin(e.geom::geography, old.geom::geography, 30)
    ) then
      raise exception 'encerramento exige foto em evidences-audit a até 30 m do cluster'
        using errcode = '23514';
    end if;
    new.resolved_at := coalesce(new.resolved_at, now());
  end if;
  return new;
end;
$$;

create trigger enforce_resolution_evidence
  before update of status on public.pothole_clusters
  for each row execute function public.enforce_resolution_evidence();

create trigger enforce_resolution_evidence_on_insert
  before insert on public.pothole_clusters
  for each row execute function public.enforce_resolution_evidence();

-- current_app_role() é criada na migration 0004; até lá a RPC falha (fechada).
create or replace function public.resolve_pothole_cluster(
  p_cluster_id   uuid,
  p_lat          double precision,
  p_lon          double precision,
  p_storage_path text,
  p_notes        text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid      uuid := auth.uid();
  c          public.pothole_clusters%rowtype;
  v_point    geometry(Point, 4326);
  v_distance double precision;
  v_evidence uuid;
  v_score    numeric;
begin
  if v_uid is null then
    raise exception 'autenticação obrigatória' using errcode = '42501';
  end if;
  if coalesce(public.current_app_role(), '') not in ('operator', 'admin') then
    raise exception 'apenas operator ou admin podem encerrar clusters' using errcode = '42501';
  end if;
  if p_lat is null or p_lon is null
     or not (p_lat between -90 and 90) or not (p_lon between -180 and 180) then
    raise exception 'coordenadas inválidas' using errcode = '22023';
  end if;

  select * into c from public.pothole_clusters where id = p_cluster_id for update;
  if not found then
    raise exception 'cluster não encontrado' using errcode = 'P0002';
  end if;
  if c.status = 'resolved' then
    raise exception 'cluster já encerrado' using errcode = '23514';
  end if;

  v_point := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  v_distance := st_distance(c.geom::geography, v_point::geography);
  if v_distance > 30 then
    raise exception 'foto a % m do cluster (máximo 30 m)', round(v_distance::numeric, 1)
      using errcode = '23514';
  end if;

  if p_storage_path is null or p_storage_path not like p_cluster_id::text || '/%'
     or not exists (select 1 from storage.objects o
                     where o.bucket_id = 'evidences-audit' and o.name = p_storage_path) then
    raise exception 'foto não encontrada em evidences-audit/<cluster_id>/' using errcode = '23514';
  end if;

  insert into public.resolution_evidences
    (cluster_id, geom, distance_m, storage_path, captured_by, notes)
  values
    (p_cluster_id, v_point, round(v_distance::numeric, 2), p_storage_path, v_uid, p_notes)
  returning id into v_evidence;

  update public.pothole_clusters
     set status = 'resolved', resolved_at = now(), updated_at = now()
   where id = p_cluster_id;

  v_score := public.recalculate_pothole_priority(p_cluster_id);

  return jsonb_build_object('cluster_id', p_cluster_id, 'evidence_id', v_evidence,
                            'distance_m', round(v_distance::numeric, 2),
                            'status', 'resolved', 'priority_score', v_score);
end;
$$;

revoke all on function public.enforce_resolution_evidence() from public, anon, authenticated;
revoke all on function public.resolve_pothole_cluster(uuid, double precision, double precision, text, text)
  from public, anon, authenticated;
grant execute on function public.resolve_pothole_cluster(uuid, double precision, double precision, text, text)
  to authenticated;
