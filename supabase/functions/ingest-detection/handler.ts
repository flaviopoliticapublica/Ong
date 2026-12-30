// Lógica da ingestão, separada do cliente Supabase para poder ser testada.
const BUCKET_LIMIT = 5 * 1024 * 1024; // igual ao de evidences-raw
const BODY_LIMIT = BUCKET_LIMIT + 64 * 1024;

export interface RpcError {
  code?: string;
  message: string;
}

export interface Store {
  findDetection(clientEventId: string): Promise<{ id: string; cluster_id: string } | null>;
  /** false quando o objeto já existia. */
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<boolean>;
  remove(path: string): Promise<void>;
  ingest(params: Record<string, unknown>): Promise<{ data: unknown; error: RpcError | null }>;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Compara os hashes em tempo constante. */
async function sameToken(received: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(received), sha256(expected)]);
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0;
}

/** Tipo pelo conteúdo: o Content-Type enviado pelo cliente não é confiável. */
function imageType(b: Uint8Array): { mime: string; ext: string } | null {
  const starts = (signature: number[], at = 0) => signature.every((v, i) => b[at + i] === v);
  if (starts([0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg" };
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png" };
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function text(form: FormData, name: string, max = 128): string | null {
  const value = form.get(name);
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.length > max) throw new HttpError(400, `campo inválido: ${name}`);
  return value;
}

function num(form: FormData, name: string, min: number, max: number, required = true): number | null {
  const raw = text(form, name, 32);
  if (raw === null) {
    if (required) throw new HttpError(400, `campo obrigatório: ${name}`);
    return null;
  }
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value) || value < min || value > max) {
    throw new HttpError(400, `${name} deve estar entre ${min} e ${max}`);
  }
  return value;
}

/** Lê o corpo sem passar do limite, mesmo sem Content-Length. */
async function readForm(request: Request): Promise<FormData> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data")) throw new HttpError(415, "use multipart/form-data");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new HttpError(413, "imagem acima de 5 MB");
    chunks.push(chunk);
  }
  try {
    return await new Response(new Blob(chunks as BlobPart[]), {
      headers: { "content-type": type },
    }).formData();
  } catch {
    throw new HttpError(400, "multipart inválido");
  }
}

async function ingest(request: Request, store: Store): Promise<Response> {
  const form = await readForm(request);

  const clientEventId = text(form, "client_event_id");
  if (!clientEventId) throw new HttpError(400, "campo obrigatório: client_event_id");
  const severity = num(form, "severity", 1, 5)!;
  if (!Number.isInteger(severity)) throw new HttpError(400, "severity deve ser inteiro");
  const detectedAt = text(form, "detected_at", 64);
  if (detectedAt && !/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(detectedAt)) {
    throw new HttpError(400, "detected_at deve ser ISO 8601 com fuso");
  }
  const params: Record<string, unknown> = {
    p_lat: num(form, "lat", -90, 90),
    p_lon: num(form, "lon", -180, 180),
    p_heading_deg: num(form, "heading_deg", 0, 360),
    p_severity: severity,
    p_confidence: num(form, "confidence", 0, 1, false),
    p_source_id: text(form, "source_id"),
    p_client_event_id: clientEventId,
  };
  if (detectedAt) params.p_detected_at = detectedAt;

  const file = form.get("image");
  if (!(file instanceof File)) throw new HttpError(400, "arquivo obrigatório: image");
  if (file.size > BUCKET_LIMIT) throw new HttpError(413, "imagem acima de 5 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = imageType(bytes);
  if (!image) throw new HttpError(415, "image deve ser JPEG, PNG ou WebP");

  // Reenvio do mesmo evento: não grava outra imagem.
  const known = await store.findDetection(clientEventId);
  if (known) {
    return json(200, {
      cluster_id: known.cluster_id,
      detection_id: known.id,
      merged_into_existing: true,
      replayed: true,
    });
  }

  const hex = [...await sha256(clientEventId)].map((v) => v.toString(16).padStart(2, "0")).join("");
  const path = `fleet/${hex}.${image.ext}`;
  const created = await store.upload(path, bytes, image.mime);

  const { data, error } = await store.ingest({ ...params, p_image_path: path });
  if (error) {
    // Só apaga o que esta requisição criou e que nenhuma detecção usa.
    if (created && !await store.findDetection(clientEventId)) await store.remove(path);
    if (error.code === "22023") throw new HttpError(400, error.message);
    throw new Error(`rpc ${error.code}: ${error.message}`);
  }
  const replayed = (data as { replayed?: boolean }).replayed === true;
  return json(replayed ? 200 : 201, data);
}

export function createHandler(token: string, store: Store) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "POST") return json(405, { error: "use POST" });
      const received = request.headers.get("authorization") ?? "";
      if (!token || !await sameToken(received, `Bearer ${token}`)) {
        return json(401, { error: "não autorizado" });
      }
      return await ingest(request, store);
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.message });
      console.error(error);
      return json(500, { error: "erro interno" });
    }
  };
}
