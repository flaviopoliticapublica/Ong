import { useCallback, useEffect, useState } from 'react';
import { explainError } from '../errors';
import { db } from '../supabase';
import { QUEUE_STATUSES, STATUS_LABEL, type Cluster, type Role } from '../types';
import ClusterMap from './ClusterMap';
import ClusterModal from './ClusterModal';

const LIMIT = 200;
const REFRESH_MS = 30_000;

export default function Dashboard({ role, email }: { role: Role; email: string }) {
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [selected, setSelected] = useState<Cluster | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data, error } = await db()
      .from('pothole_clusters')
      .select('id,status,priority_score,severity,detection_count,last_seen_at,lat,lon')
      .in('status', [...QUEUE_STATUSES])
      .order('priority_score', { ascending: false })
      .order('last_seen_at', { ascending: false })
      .limit(LIMIT);
    setLoading(false);
    if (error) setError(explainError(error));
    else {
      setError('');
      setClusters(data as Cluster[]);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-2 text-white">
        <h1 className="font-semibold">Buracos — Guaianases</h1>
        <div className="flex items-center gap-3 text-sm">
          <span>{email} · {role}</span>
          <button className="underline" onClick={() => void load()}>Atualizar</button>
          <button className="underline" onClick={() => void db().auth.signOut()}>Sair</button>
        </div>
      </header>
      {error && <p role="alert" className="bg-red-100 px-4 py-2 text-sm text-red-800">{error}</p>}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="h-1/2 md:h-auto md:flex-1">
          <ClusterMap clusters={clusters} selected={selected} onSelect={setSelected} />
        </div>
        <aside className="h-1/2 overflow-y-auto border-slate-200 md:h-auto md:w-96 md:border-l">
          <h2 className="sticky top-0 bg-white px-4 py-2 text-sm font-semibold">
            Fila ({clusters.length}{clusters.length === LIMIT ? '+' : ''})
          </h2>
          {loading && <p className="px-4 text-sm text-slate-500">Carregando…</p>}
          {!loading && !error && clusters.length === 0 && (
            <p className="px-4 text-sm text-slate-500">Nenhum buraco na fila.</p>
          )}
          <ul>
            {clusters.map((cluster) => (
              <li key={cluster.id}>
                <button onClick={() => setSelected(cluster)}
                  className="flex w-full items-center gap-3 border-t border-slate-100 px-4 py-3 text-left hover:bg-slate-50">
                  <span className="w-12 text-lg font-bold tabular-nums">
                    {Math.round(cluster.priority_score)}
                  </span>
                  <span className="text-sm">
                    <span className="block font-medium">
                      {STATUS_LABEL[cluster.status]} · severidade {cluster.severity}
                    </span>
                    <span className="block text-slate-500">
                      {cluster.detection_count} detecção(ões) · visto{' '}
                      {new Date(cluster.last_seen_at).toLocaleString('pt-BR')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
      {selected && (
        <ClusterModal key={selected.id} cluster={selected} role={role}
          onClose={() => setSelected(null)} onResolved={() => void load()} />
      )}
    </div>
  );
}
