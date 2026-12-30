-- Schema base: detecção de buracos (Guaianases). Geometrias em SRID 4326;
-- distâncias em metros sempre via geography.
create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
set search_path = public, extensions;

create table public.districts (
  id              uuid primary key default gen_random_uuid(),
  name            text not null unique,
  geom            geometry(MultiPolygon, 4326) not null,
  rain_risk_score smallint not null default 0 check (rain_risk_score between 0 and 15),
  created_at      timestamptz not null default now()
);

-- Pontos de interesse e corredores de ônibus (linhas) usados no score.
create table public.sensitive_pois (
  id         uuid primary key default gen_random_uuid(),
  poi_type   text not null check (poi_type in ('school', 'hospital', 'health_unit', 'bus_corridor')),
  name       text not null,
  geom       geometry(Geometry, 4326) not null,
  created_at timestamptz not null default now()
);

create table public.pothole_clusters (
  id                     uuid primary key default gen_random_uuid(),
  district_id            uuid references public.districts (id),
  geom                   geometry(Point, 4326) not null,
  heading_deg            numeric(5, 2) not null check (heading_deg >= 0 and heading_deg < 360),
  status                 text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  severity               smallint not null check (severity between 1 and 5),
  detection_count        integer not null default 1 check (detection_count >= 1),
  priority_score         numeric(5, 2) not null default 0 check (priority_score between 0 and 100),
  priority_breakdown     jsonb not null default '{}'::jsonb,
  priority_calculated_at timestamptz,
  first_detected_at      timestamptz not null default now(),
  last_detected_at       timestamptz not null default now(),
  resolved_at            timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create table public.pothole_detections (
  id              uuid primary key default gen_random_uuid(),
  cluster_id      uuid not null references public.pothole_clusters (id) on delete restrict,
  geom            geometry(Point, 4326) not null,
  heading_deg     numeric(5, 2) not null check (heading_deg >= 0 and heading_deg < 360),
  severity        smallint not null check (severity between 1 and 5),
  confidence      numeric(4, 3) check (confidence between 0 and 1),
  source_id       text,
  client_event_id text unique,
  image_path      text,
  detected_at     timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create table public.resolution_evidences (
  id           uuid primary key default gen_random_uuid(),
  cluster_id   uuid not null references public.pothole_clusters (id) on delete restrict,
  geom         geometry(Point, 4326) not null,
  distance_m   numeric(7, 2) not null check (distance_m >= 0 and distance_m <= 30),
  storage_path text not null unique,
  captured_by  uuid not null,
  notes        text,
  created_at   timestamptz not null default now()
);

create index districts_geom_gix on public.districts using gist (geom);
create index districts_geog_gix on public.districts using gist ((geom::geography));
create index sensitive_pois_geom_gix on public.sensitive_pois using gist (geom);
create index sensitive_pois_geog_gix on public.sensitive_pois using gist ((geom::geography));
create index pothole_clusters_geom_gix on public.pothole_clusters using gist (geom);
create index pothole_clusters_geog_gix on public.pothole_clusters using gist ((geom::geography));
create index pothole_detections_geom_gix on public.pothole_detections using gist (geom);
create index pothole_detections_geog_gix on public.pothole_detections using gist ((geom::geography));
create index resolution_evidences_geom_gix on public.resolution_evidences using gist (geom);
create index resolution_evidences_geog_gix on public.resolution_evidences using gist ((geom::geography));

create index pothole_clusters_queue_idx on public.pothole_clusters (status, priority_score desc);
create index pothole_detections_cluster_idx on public.pothole_detections (cluster_id);
create index resolution_evidences_cluster_idx on public.resolution_evidences (cluster_id);
