# Projeto: Detecção de Buracos — Guaianases (MVP)

## Stack

- Supabase (Auth, Storage, Edge Functions em Deno/TypeScript)
- PostgreSQL + PostGIS (SRID 4326; distâncias em metros via `geography`)
- Python 3 (psycopg, urllib) para testes de pipeline e ingestão
- Front-end: React + TypeScript + Tailwind + @supabase/supabase-js + MapLibre ou Leaflet

## Regras inegociáveis

1. Deduplicação: raio de 6 m reais (`geography`) e tolerância de direção ±45° (`heading_deg`).
2. `pothole_detections` e `resolution_evidences` são imutáveis via trigger (`BEFORE UPDATE OR DELETE`).
3. Encerramento (`status = 'resolved'`) exige foto em `evidences-audit` dentro de 30 m via `resolve_pothole_cluster`.
4. Nunca colocar `SUPABASE_SERVICE_ROLE_KEY` ou `FLEET_INGEST_TOKEN` no front-end.
5. Buckets `evidences-raw` e `evidences-audit` devem permanecer privados (`public = false`).

## Comandos de verificação

- Migrations: `supabase db lint` / `supabase db push`
- Teste de banco: `python3 scripts/test_pothole_pipeline.py`
- Teste HTTP: `python3 scripts/send_synthetic_detection.py`
