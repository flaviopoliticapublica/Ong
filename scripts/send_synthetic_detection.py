#!/usr/bin/env python3
"""Envia uma detecção sintética (PNG 1x1) para a função de ingestão.

Uso:
    INGEST_FUNCTION_URL=https://<projeto>.supabase.co/functions/v1/<função> \\
    FLEET_INGEST_TOKEN=... python3 scripts/send_synthetic_detection.py

Campos multipart enviados: lat, lon, heading_deg, severity, confidence,
detected_at, source_id, client_event_id e o arquivo image.
Grava dados de verdade no ambiente apontado pela URL.
"""
import json
import os
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zlib
from datetime import datetime, timezone


def png_1x1():
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)  # 1x1, RGB de 8 bits
    pixels = zlib.compress(b"\x00\x80\x80\x80")  # filtro 0 + um pixel cinza
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")


def multipart(fields, filename, content):
    boundary = uuid.uuid4().hex
    body = b""
    for name, value in fields.items():
        body += (
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'
        ).encode()
    body += (
        f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{filename}"\r\n'
        "Content-Type: image/png\r\n\r\n"
    ).encode()
    body += content + f"\r\n--{boundary}--\r\n".encode()
    return body, f"multipart/form-data; boundary={boundary}"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Não segue redirecionamentos, para o token não ir a outro servidor."""

    def redirect_request(self, *args, **kwargs):
        return None


def main():
    url = os.environ.get("INGEST_FUNCTION_URL")
    token = os.environ.get("FLEET_INGEST_TOKEN")
    if not url or not token:
        print("Defina INGEST_FUNCTION_URL e FLEET_INGEST_TOKEN.", file=sys.stderr)
        return 2
    parsed = urllib.parse.urlparse(url)
    local = parsed.hostname in ("localhost", "127.0.0.1")
    if parsed.scheme != "https" and not (parsed.scheme == "http" and local):
        print("INGEST_FUNCTION_URL deve usar https (http só em localhost).", file=sys.stderr)
        return 2

    event_id = str(uuid.uuid4())
    body, content_type = multipart(
        {
            "lat": "-23.5420",
            "lon": "-46.4150",
            "heading_deg": "90",
            "severity": "3",
            "confidence": "0.9",
            "detected_at": datetime.now(timezone.utc).isoformat(),
            "source_id": "teste-sintetico",
            "client_event_id": event_id,
        },
        f"{event_id}.png",
        png_1x1(),
    )
    request = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": content_type},
    )
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, raw = error.code, error.read()
    except (urllib.error.URLError, TimeoutError) as error:
        print(f"Falha de conexão: {error}", file=sys.stderr)
        return 1

    print(f"HTTP {status}")
    text = raw.decode("utf-8", errors="replace")
    try:
        print(json.dumps(json.loads(text), indent=2, ensure_ascii=False))
    except ValueError:
        print(f"Resposta não é JSON:\n{text}")
        return 1
    return 0 if 200 <= status < 300 else 1


if __name__ == "__main__":
    sys.exit(main())
