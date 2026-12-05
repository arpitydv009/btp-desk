import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import Login from './components/Login';
import EntryScreen from './components/EntryScreen';
import Admin from './components/Admin';

type Role = 'loading' | 'operator' | 'admin' | 'unknown';

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash === '#/admin' ? 'admin' : 'entry';
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [role, setRole] = useState<Role>('loading');
  const route = useHashRoute();

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) {
      setRole('loading');
      return;
    }
    void supabase
      .from('profiles')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => setRole(data?.role === 'admin' ? 'admin' : data?.role === 'operator' ? 'operator' : 'unknown'));
  }, [userId]);

  if (session === undefined) return <div className="boot" />;
  if (!session) return <Login />;

  if (route === 'admin') {
    if (role === 'loading') return <div className="boot">Checking access…</div>;
    // The real protection is Row Level Security in the database; this only avoids showing empty tables.
    if (role !== 'admin') {
      return (
        <div className="boot">
          <p>Admin access only.</p>
          <a href="#/">Back to the entry screen</a>
        </div>
      );
    }
    return <Admin />;
  }

  return <EntryScreen userId={session.user.id} email={session.user.email ?? ''} isAdmin={role === 'admin'} />;
}
