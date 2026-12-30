export type Role = 'operator' | 'auditor' | 'admin';

export const QUEUE_STATUSES = ['detected', 'triaged', 'dispatched'] as const;
export type Status = (typeof QUEUE_STATUSES)[number] | 'resolved';

export const STATUS_LABEL: Record<Status, string> = {
  detected: 'Detectado',
  triaged: 'Triado',
  dispatched: 'Equipe enviada',
  resolved: 'Resolvido',
};

export interface Cluster {
  id: string;
  status: Status;
  priority_score: number;
  severity: number;
  detection_count: number;
  last_seen_at: string;
  lat: number;
  lon: number;
}

export const canMutate = (role: Role) => role === 'operator' || role === 'admin';
