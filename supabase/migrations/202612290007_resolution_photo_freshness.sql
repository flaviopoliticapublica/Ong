-- A foto de encerramento precisa ser de quem encerra e posterior à última detecção.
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
      raise exception 'cluster não pode ser criado já como resolved' using errcode = 'P0001';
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
         and o.owner_id = e.captured_by::text
         and o.created_at >= (select max(d.created_at) from public.pothole_detections d
                               where d.cluster_id = e.cluster_id)
       where e.cluster_id = old.id
         and e.storage_path like old.id::text || '/%'
         and st_dwithin(e.geom::geography, old.geom::geography, 30)
    ) then
      raise exception 'encerramento exige foto em evidences-audit a até 30 m do cluster'
        using errcode = 'P0001';
    end if;
    new.resolved_at := coalesce(new.resolved_at, now());
  end if;
  return new;
end;
$$;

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
  v_owner    text;
  v_sent_at  timestamptz;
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
    raise exception 'cluster já encerrado' using errcode = 'P0001';
  end if;

  v_point := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  v_distance := st_distance(c.geom::geography, v_point::geography);
  if v_distance > 30 then
    raise exception 'foto a % m do cluster (máximo 30 m)', round(v_distance::numeric, 1)
      using errcode = 'P0001';
  end if;

  select o.owner_id, o.created_at into v_owner, v_sent_at
    from storage.objects o
   where o.bucket_id = 'evidences-audit' and o.name = p_storage_path;
  if not found or p_storage_path not like p_cluster_id::text || '/%' then
    raise exception 'foto não encontrada em evidences-audit/<cluster_id>/' using errcode = 'P0001';
  end if;
  if v_owner is distinct from v_uid::text then
    raise exception 'a foto precisa ter sido enviada por quem encerra' using errcode = 'P0001';
  end if;
  -- Horário do servidor (created_at), não o relógio do veículo (detected_at).
  if v_sent_at < (select max(d.created_at) from public.pothole_detections d
                   where d.cluster_id = p_cluster_id) then
    raise exception 'foto anterior à última detecção: tire uma nova' using errcode = 'P0001';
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

-- A Edge Function consulta client_event_id; não depender dos grants padrão do projeto.
grant select on public.pothole_detections to service_role;
