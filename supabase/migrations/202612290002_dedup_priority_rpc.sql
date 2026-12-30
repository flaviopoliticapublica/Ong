-- Score de prioridade (0–100) e ingestão com deduplicação.
set search_path = public, extensions;

-- Componentes:
--   gravidade/reincidência 0–30: severidade máxima x4 (até 20) + 2 por detecção repetida
--                                ou buraco já resolvido no mesmo ponto (até 10)
--   corredor de ônibus     0–25: a até 15 m de um 'bus_corridor'
--   equipamento sensível   0–20: school/hospital/health_unit a até 100 m = 20; até 200 m = 10
--   risco de chuva         0–15: districts.rain_risk_score
--   idade/SLA              0–10: proporcional à idade, máximo ao atingir 15 dias
create or replace function public.recalculate_pothole_priority(p_cluster_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  c             public.pothole_clusters%rowtype;
  v_previous    integer;
  v_severity    numeric;
  v_bus         numeric := 0;
  v_poi         numeric := 0;
  v_poi_dist    double precision;
  v_rain        numeric := 0;
  v_age_days    numeric;
  v_age         numeric;
  v_total       numeric;
begin
  select * into c from public.pothole_clusters where id = p_cluster_id for update;
  if not found then
    raise exception 'cluster % não encontrado', p_cluster_id using errcode = 'P0002';
  end if;

  select count(*) into v_previous
    from public.pothole_clusters o
   where o.id <> c.id
     and o.status = 'resolved'
     and st_dwithin(o.geom::geography, c.geom::geography, 6);

  v_severity := c.severity * 4 + least(10, (c.detection_count - 1 + v_previous) * 2);

  if exists (select 1 from public.sensitive_pois p
              where p.poi_type = 'bus_corridor'
                and st_dwithin(p.geom::geography, c.geom::geography, 15)) then
    v_bus := 25;
  end if;

  select min(st_distance(p.geom::geography, c.geom::geography)) into v_poi_dist
    from public.sensitive_pois p
   where p.poi_type in ('school', 'hospital', 'health_unit')
     and st_dwithin(p.geom::geography, c.geom::geography, 200);
  if v_poi_dist is not null then
    v_poi := case when v_poi_dist <= 100 then 20 else 10 end;
  end if;

  select coalesce(max(d.rain_risk_score), 0) into v_rain
    from public.districts d where d.id = c.district_id;

  v_age_days := greatest(0, extract(epoch from (coalesce(c.resolved_at, now()) - c.first_detected_at)) / 86400.0);
  v_age := round(least(10, v_age_days / 15.0 * 10), 2);

  v_total := least(100, v_severity + v_bus + v_poi + v_rain + v_age);

  update public.pothole_clusters
     set priority_score = v_total,
         priority_breakdown = jsonb_build_object(
           'severity_recurrence', v_severity,
           'bus_corridor', v_bus,
           'sensitive_poi', v_poi,
           'rain_risk', v_rain,
           'age_sla', v_age,
           'inputs', jsonb_build_object(
             'severity', c.severity,
             'detection_count', c.detection_count,
             'previous_resolved', v_previous,
             'poi_distance_m', round(v_poi_dist::numeric, 2),
             'age_days', round(v_age_days, 2))),
         priority_calculated_at = now(),
         updated_at = now()
   where id = p_cluster_id;

  return v_total;
end;
$$;

create or replace function public.ingest_pothole_detection(
  p_lat             double precision,
  p_lon             double precision,
  p_heading_deg     numeric,
  p_severity        smallint,
  p_confidence      numeric default null,
  p_detected_at     timestamptz default now(),
  p_source_id       text default null,
  p_client_event_id text default null,
  p_image_path      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_point     geometry(Point, 4326);
  v_heading   numeric(5, 2);
  v_at        timestamptz := coalesce(p_detected_at, now());
  v_cluster   uuid;
  v_detection uuid;
  v_dedup     boolean := false;
  v_score     numeric;
begin
  if p_lat is null or p_lon is null
     or not (p_lat between -90 and 90) or not (p_lon between -180 and 180) then
    raise exception 'coordenadas inválidas' using errcode = '22023';
  end if;
  if p_heading_deg is null or not (p_heading_deg >= 0 and p_heading_deg <= 360) then
    raise exception 'heading_deg deve estar entre 0 e 360' using errcode = '22023';
  end if;
  if p_severity is null or p_severity not between 1 and 5 then
    raise exception 'severity deve estar entre 1 e 5' using errcode = '22023';
  end if;
  if v_at > now() + interval '5 minutes' then
    raise exception 'detected_at no futuro' using errcode = '22023';
  end if;

  v_point := st_setsrid(st_makepoint(p_lon, p_lat), 4326);
  v_heading := mod(round(p_heading_deg, 2), 360);

  -- Serializa ingestões para que envios simultâneos não criem clusters duplicados.
  perform pg_advisory_xact_lock(hashtext('public.ingest_pothole_detection'));

  if p_client_event_id is not null then
    select d.cluster_id, d.id into v_cluster, v_detection
      from public.pothole_detections d where d.client_event_id = p_client_event_id;
    if found then
      return jsonb_build_object('cluster_id', v_cluster, 'detection_id', v_detection,
                                'merged_into_existing', true, 'replayed', true);
    end if;
  end if;

  select c.id into v_cluster
    from public.pothole_clusters c
   where c.status <> 'resolved'
     and st_dwithin(c.geom::geography, v_point::geography, 6)
     and abs(mod(c.heading_deg - v_heading + 540, 360) - 180) <= 45
   order by st_distance(c.geom::geography, v_point::geography)
   limit 1
   for update;

  if v_cluster is null then
    insert into public.pothole_clusters
      (district_id, geom, heading_deg, severity, first_detected_at, last_detected_at)
    values
      ((select d.id from public.districts d where st_intersects(d.geom, v_point) order by d.name limit 1),
       v_point, v_heading, p_severity, v_at, v_at)
    returning id into v_cluster;
  else
    v_dedup := true;
    -- Centróide refinado: 80% posição atual, 20% nova leitura.
    update public.pothole_clusters c
       set geom = st_setsrid(st_makepoint(
                    st_x(c.geom) * 0.8 + p_lon * 0.2,
                    st_y(c.geom) * 0.8 + p_lat * 0.2), 4326),
           severity = greatest(c.severity, p_severity),
           detection_count = c.detection_count + 1,
           first_detected_at = least(c.first_detected_at, v_at),
           last_detected_at = greatest(c.last_detected_at, v_at),
           updated_at = now()
     where c.id = v_cluster;
  end if;

  insert into public.pothole_detections
    (cluster_id, geom, heading_deg, severity, confidence, source_id, client_event_id, image_path, detected_at)
  values
    (v_cluster, v_point, v_heading, p_severity, p_confidence, p_source_id, p_client_event_id, p_image_path, v_at)
  returning id into v_detection;

  v_score := public.recalculate_pothole_priority(v_cluster);

  return jsonb_build_object('cluster_id', v_cluster, 'detection_id', v_detection,
                            'merged_into_existing', v_dedup, 'replayed', false, 'priority_score', v_score);
end;
$$;

-- O Supabase concede EXECUTE a anon/authenticated por padrão: revogar já aqui.
revoke all on function public.recalculate_pothole_priority(uuid) from public, anon, authenticated;
revoke all on function public.ingest_pothole_detection(
  double precision, double precision, numeric, smallint, numeric, timestamptz, text, text, text)
  from public, anon, authenticated;
grant execute on function public.recalculate_pothole_priority(uuid) to service_role;
grant execute on function public.ingest_pothole_detection(
  double precision, double precision, numeric, smallint, numeric, timestamptz, text, text, text)
  to service_role;
