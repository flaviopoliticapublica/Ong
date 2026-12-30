import { useState, type FormEvent } from 'react';
import { db } from '../supabase';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await db().auth.signInWithPassword({ email, password });
    if (error) setError('Não foi possível entrar. Confira e-mail e senha.');
    setBusy(false);
  }

  const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2';
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-100 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold">Buracos — Guaianases</h1>
        <label className="block text-sm">
          E-mail
          <input className={input} type="email" autoComplete="username" required value={email}
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block text-sm">
          Senha
          <input className={input} type="password" autoComplete="current-password" required
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button disabled={busy}
          className="w-full rounded bg-slate-900 py-2 font-medium text-white disabled:opacity-50">
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  );
}
