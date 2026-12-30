import { useCallback, useEffect, useState } from 'react';
import { explainError } from '../errors';
import { db } from '../supabase';
import { canMutate, STATUS_LABEL, type Cluster, type Role } from '../types';
import ResolveForm from './ResolveForm';

const SIGNED_URL_SECONDS = 300;

interface Photo {
  path: string;
  url: string | null;
  error?: string;
}

async function sign(bucket: 'evidences-raw' | 'evidences-audit', path: string): Promise<Photo> {
  const { data, error } = await db().storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS);
  return { path, url: data?.signedUrl ?? null, error: error ? explainError(error) : undefined };
}

function Gallery({ title, photos }: { title: string; photos: Photo[] }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {photos.length === 0 && <p className="text-sm text-slate-500">Sem fotos.</p>}
      <div className="grid grid-cols-2 gap-2">
        {photos.map((photo) =>
          photo.url ? (
            <a key={photo.path} href={photo.url} target="_blank" rel="noreferrer">
              <img src={photo.url} alt={title} className="h-32 w-full rounded object-cover" />
            </a>
          ) : (
            <p key={photo.path} className="text-sm text-red-700">{photo.error}</p>
          ),
        )}
      </div>
    </section>
  );
}

interface Props {
  cluster: Cluster;
  role: Role;
  onClose: () => void;
  onResolved: () => void;
}

export default function ClusterModal({ cluster, role, onClose, onResolved }: Props) {
  const [raw, setRaw] = useState<Photo[]>([]);
  const [audit, setAudit] = useState<Photo[]>([]);
  const [error, setError] = useState('');
  const [resolved, setResolved] = useState(false);

  const loadPhotos = useCallback(async () => {
    const [detections, evidences] = await Promise.all([
      db().from('pothole_detections').select('image_path')
        .eq('cluster_id', cluster.id).not('image_path', 'is', null)
        .order('detected_at', { ascending: false }).limit(12),
      db().from('resolution_evidences').select('storage_path')
        .eq('cluster_id', cluster.id).order('created_at', { ascending: false }),
    ]);
    const failure = detections.error ?? evidences.error;
    if (failure) setError(explainError(failure));
    setRaw(await Promise.all(
      (detections.data ?? []).map((d) => sign('evidences-raw', d.image_path as string))));
    setAudit(await Promise.all(
      (evidences.data ?? []).map((e) => sign('evidences-audit', e.storage_path as string))));
  }, [cluster.id]);

  useEffect(() => {
    void loadPhotos();
  }, [loadPhotos]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="cluster-title"
        className="max-h-full w-full max-w-lg space-y-4 overflow-y-auto rounded-lg bg-white p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="cluster-title" className="text-lg font-semibold">
              Prioridade {Math.round(cluster.priority_score)} ·{' '}
              {STATUS_LABEL[resolved ? 'resolved' : cluster.status]}
            </h2>
            <p className="text-sm text-slate-500">
              {cluster.lat.toFixed(6)}, {cluster.lon.toFixed(6)} · severidade {cluster.severity} ·{' '}
              {cluster.detection_count} detecção(ões)
            </p>
          </div>
          <button onClick={onClose} className="underline">Fechar</button>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <Gallery title="Detecções (evidences-raw)" photos={raw} />
        <Gallery title="Pós-reparo (evidences-audit)" photos={audit} />
        {resolved && <p role="status" className="text-green-700">Buraco encerrado.</p>}
        {!resolved && canMutate(role) && (
          <ResolveForm cluster={cluster}
            onResolved={() => {
              setResolved(true);
              onResolved();
              void loadPhotos();
            }} />
        )}
      </div>
    </div>
  );
}
