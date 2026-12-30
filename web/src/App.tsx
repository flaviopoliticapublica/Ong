import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import Dashboard from './components/Dashboard';
import Login from './components/Login';
import { explainError } from './errors';
import { supabase } from './supabase';
import type { Role } from './types';

type RoleState = { status: 'loading' } | { status: 'ok'; role: Role } | { status: 'denied'; detail: string };

function Notice({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto max-w-md p-8 text-center text-slate-700">{children}</main>;
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [roleState, setRoleState] = useState<RoleState>({ status: 'loading' });
  const userId = session?.user.id;

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !userId) return;
    let active = true;
    setRoleState({ status: 'loading' });
    supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (data) setRoleState({ status: 'ok', role: data.role as Role });
        else
          setRoleState({
            status: 'denied',
            detail: error ? explainError(error) : 'Seu usuário não tem papel cadastrado.',
          });
      });
    return () => {
      active = false;
    };
  }, [userId]);

  if (!supabase) {
    return <Notice>Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY em web/.env.</Notice>;
  }
  if (session === undefined) return <Notice>Carregando…</Notice>;
  if (session === null) return <Login />;
  if (roleState.status === 'loading') return <Notice>Carregando permissões…</Notice>;
  if (roleState.status === 'denied') {
    return (
      <Notice>
        <p className="mb-4">{roleState.detail}</p>
        <button className="underline" onClick={() => supabase!.auth.signOut()}>
          Sair
        </button>
      </Notice>
    );
  }
  return <Dashboard role={roleState.role} email={session.user.email ?? ''} />;
}
