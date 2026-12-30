/** Erros do PostgREST (code) e do Storage (statusCode/message). */
interface ApiError {
  code?: string;
  statusCode?: string;
  message?: string;
}

export function explainError(error: unknown): string {
  const e = (error ?? {}) as ApiError;
  const message = e.message ?? String(error);
  if (e.code === '42501') {
    return `Sem permissão: seu papel não permite esta ação, ou o registro é imutável. (42501: ${message})`;
  }
  if (e.code === 'P0001') {
    return `Encerramento recusado: falta a foto de evidência ou ela está a mais de 30 m do buraco. (P0001: ${message})`;
  }
  if (e.statusCode === '403' || /row-level security/i.test(message)) {
    return `Sem permissão para enviar ou ler este arquivo. (${message})`;
  }
  return message;
}
