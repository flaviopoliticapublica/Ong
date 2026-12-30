#!/usr/bin/env python3
"""Teste de ponta a ponta do pipeline de buracos direto no banco.

Uso:
    pip install -r scripts/requirements.txt
    DATABASE_URL=postgresql://... python3 scripts/test_pothole_pipeline.py

Tudo roda em uma única transação, desfeita com rollback() no final. A conexão
precisa poder fazer SET ROLE para service_role e authenticated (usuário postgres).
Enquanto o teste roda, outras ingestões ficam esperando: não rode em produção.
"""
import math
import os
import sys
import uuid

import psycopg

# Ponto no mar, longe de Guaianases, para não colidir com clusters reais.
BASE_LAT, BASE_LON = -24.5000, -44.0000
M_PER_DEG_LAT = 110_750.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(BASE_LAT))


def offset(north_m=0.0, east_m=0.0):
    return BASE_LAT + north_m / M_PER_DEG_LAT, BASE_LON + east_m / M_PER_DEG_LON


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print(f"  OK  {message}")


def set_role(cur, role):
    cur.execute(f"set local role {role}" if role else "reset role")


def ingest(cur, heading, north_m=0.0, east_m=0.0):
    lat, lon = offset(north_m, east_m)
    set_role(cur, "service_role")
    cur.execute(
        "select public.ingest_pothole_detection("
        "%s::float8, %s::float8, %s::numeric, 3::smallint, p_source_id => 'teste-pipeline')",
        (lat, lon, heading),
    )
    result = cur.fetchone()[0]
    set_role(cur, None)
    return result


def resolve(cur, cluster_id, north_m, path):
    lat, lon = offset(north_m)
    set_role(cur, "authenticated")
    cur.execute(
        "select public.resolve_pothole_cluster(%s::uuid, %s::float8, %s::float8, %s::text)",
        (cluster_id, lat, lon, path),
    )
    result = cur.fetchone()[0]
    set_role(cur, None)
    return result


def cluster_row(cur, cluster_id):
    cur.execute(
        "select detection_count, status from public.pothole_clusters where id = %s",
        (cluster_id,),
    )
    return cur.fetchone()


def run(conn):
    cur = conn.cursor()
    cur.execute("set local lock_timeout = '5s'")
    cur.execute("set local statement_timeout = '30s'")

    print("Deduplicação: 3 passagens na mesma direção")
    first = ingest(cur, 90)
    second = ingest(cur, 100, east_m=3)
    third = ingest(cur, 80, east_m=5)
    cluster_id = first["cluster_id"]
    check(first["merged_into_existing"] is False, "passagem 1 abre um cluster")
    for number, result in ((2, second), (3, third)):
        check(result["merged_into_existing"] is True, f"passagem {number} é mesclada")
        check(result["cluster_id"] == cluster_id, f"passagem {number} usa o mesmo cluster_id")
    check(cluster_row(cur, cluster_id)[0] == 3, "detection_count = 3")

    print("Sentido oposto")
    opposite = ingest(cur, 270)
    check(opposite["merged_into_existing"] is False, "não mescla a 180°")
    check(opposite["cluster_id"] != cluster_id, "abre outro cluster")

    print("Passagem a 30 m")
    distant = ingest(cur, 90, north_m=30)
    check(distant["merged_into_existing"] is False, "não mescla a 30 m")
    check(
        distant["cluster_id"] not in (cluster_id, opposite["cluster_id"]),
        "abre um novo cluster",
    )

    print("Encerramento")
    user_id = str(uuid.uuid4())
    cur.execute("insert into auth.users (id) values (%s)", (user_id,))
    cur.execute(
        "insert into public.user_roles (user_id, role) values (%s, 'operator')", (user_id,)
    )
    cur.execute(
        "select set_config('request.jwt.claim.sub', %s, true),"
        " set_config('request.jwt.claims', json_build_object('sub', %s::text)::text, true)",
        (user_id, user_id),
    )
    path = f"{cluster_id}/teste-{uuid.uuid4()}.png"
    # Só o registro do objeto; nenhum arquivo é enviado ao Storage.
    cur.execute(
        "insert into storage.objects (bucket_id, name, owner_id) values ('evidences-audit', %s, %s)",
        (path, user_id),
    )
    for label, owner, age in (
        ("enviada por outra pessoa", str(uuid.uuid4()), "0 hours"),
        ("anterior à última detecção", user_id, "1 hour"),
    ):
        other = f"{cluster_id}/teste-{uuid.uuid4()}.png"
        cur.execute(
            "insert into storage.objects (bucket_id, name, owner_id, created_at)"
            " values ('evidences-audit', %s, %s, now() - %s::interval)",
            (other, owner, age),
        )
        try:
            with conn.transaction():
                resolve(cur, cluster_id, -10, other)
        except psycopg.errors.RaiseException:
            check(True, f"recusa foto {label}")
        else:
            raise AssertionError(f"aceitou foto {label}")
        set_role(cur, None)

    try:
        with conn.transaction():  # savepoint: o erro esperado não aborta o teste
            resolve(cur, cluster_id, -45, path)
    except psycopg.errors.RaiseException as error:
        check("máximo 30 m" in str(error), "recusa foto a mais de 30 m")
    else:
        raise AssertionError("encerrou um cluster com foto a mais de 30 m")
    set_role(cur, None)
    check(cluster_row(cur, cluster_id)[1] == "detected", "cluster continua aberto")

    resolved = resolve(cur, cluster_id, -10, path)
    check(resolved["status"] == "resolved", "conclui com foto dentro de 30 m")
    check(cluster_row(cur, cluster_id)[1] == "resolved", "status gravado como resolved")


def main():
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("Defina DATABASE_URL.", file=sys.stderr)
        return 2
    with psycopg.connect(url, connect_timeout=10) as conn:
        try:
            run(conn)
        except (AssertionError, psycopg.Error) as error:
            print(f"FALHOU: {error}", file=sys.stderr)
            return 1
        finally:
            conn.rollback()
    print("Todos os testes passaram (transação desfeita).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
