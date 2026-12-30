// Ingestão de detecções da frota. Autenticação por FLEET_INGEST_TOKEN
// (verify_jwt = false em supabase/config.toml).
import { createClient } from "npm:@supabase/supabase-js@2";
import { createHandler, type Store } from "./handler.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const bucket = () => supabase.storage.from("evidences-raw");

const store: Store = {
  async findDetection(clientEventId) {
    const { data, error } = await supabase.from("pothole_detections")
      .select("id, cluster_id").eq("client_event_id", clientEventId).maybeSingle();
    if (error) throw new Error(`consulta: ${error.message}`);
    return data;
  },
  async upload(path, bytes, contentType) {
    const { error } = await bucket().upload(path, bytes, { contentType, upsert: false });
    if (!error) return true;
    if ((error as { statusCode?: string }).statusCode === "409" || /already exists/i.test(error.message)) {
      return false;
    }
    throw new Error(`upload: ${error.message}`);
  },
  async remove(path) {
    const { error } = await bucket().remove([path]);
    if (error) console.error(`remoção de ${path}: ${error.message}`);
  },
  async ingest(params) {
    const { data, error } = await supabase.rpc("ingest_pothole_detection", params);
    return { data, error };
  },
};

Deno.serve(createHandler(Deno.env.get("FLEET_INGEST_TOKEN") ?? "", store));
