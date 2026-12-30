import { useState } from 'react';
import { explainError } from '../errors';
import { currentPosition, distanceM, type Position } from '../geo';
import { preparePhoto } from '../image';
import { db } from '../supabase';
import type { Cluster } from '../types';

interface Upload {
  path: string;
  position: Position;
}

/**
 * Encerramento em 2 passos: (a) foto para evidences-audit; (b) RPC
 * resolve_pothole_cluster. O front nunca faz UPDATE em pothole_clusters.
 */
export default function ResolveForm({ cluster, onResolved }: { cluster: Cluster; onResolved: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(explainError(cause));
    } finally {
      setBusy(false);
    }
  }

  const sendPhoto = () =>
    run(async () => {
      const position = await currentPosition();
      const distance = distanceM(position, cluster);
      // Fotos não podem ser apagadas: não envia o que o banco certamente recusaria.
      if (distance > 31) {
        throw new Error(`Você está a ${Math.round(distance)} m do buraco. Aproxime-se até 30 m.`);
      }
      const { blob, extension } = await preparePhoto(file!);
      const path = `${cluster.id}/after_${Date.now()}.${extension}`;
      const { error } = await db().storage.from('evidences-audit')
        .upload(path, blob, { contentType: blob.type, upsert: false });
      if (error) throw error;
      setUpload({ path, position });
    });

  const confirm = () =>
    run(async () => {
      const { error } = await db().rpc('resolve_pothole_cluster', {
        p_cluster_id: cluster.id,
        p_lat: upload!.position.lat,
        p_lon: upload!.position.lon,
        p_storage_path: upload!.path,
        p_notes: notes.trim() || null,
      });
      if (error) throw error;
      onResolved();
    });

  const button = 'w-full rounded py-2 font-medium text-white disabled:opacity-50';
  return (
    <section className="space-y-3 border-t border-slate-200 pt-4">
      <h3 className="text-sm font-semibold">Encerrar (foto obrigatória)</h3>
      {!upload ? (
        <>
          <p className="text-sm text-slate-600">Passo 1 de 2: foto do reparo, tirada no local.</p>
          <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
            aria-label="Foto pós-reparo" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <button className={`${button} bg-slate-900`} disabled={!file || busy} onClick={sendPhoto}>
            {busy ? 'Enviando…' : 'Enviar foto'}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            Passo 2 de 2: foto enviada a {Math.round(distanceM(upload.position, cluster))} m do
            buraco (precisão do GPS: ±{Math.round(upload.position.accuracy)} m).
          </p>
          <textarea className="w-full rounded border border-slate-300 p-2 text-sm"
            aria-label="Observações" placeholder="Observações (opcional)" value={notes}
            onChange={(e) => setNotes(e.target.value)} />
          <button className={`${button} bg-green-700`} disabled={busy} onClick={confirm}>
            {busy ? 'Encerrando…' : 'Confirmar encerramento'}
          </button>
          <button className="w-full text-sm underline" disabled={busy} onClick={() => setUpload(null)}>
            Tirar outra foto
          </button>
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
