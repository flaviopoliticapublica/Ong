import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** null quando o ambiente não foi configurado (a tela explica o que falta). */
export const supabase = url && anonKey ? createClient(url, anonKey) : null;

export function db() {
  if (!supabase) throw new Error('Supabase não configurado');
  return supabase;
}
