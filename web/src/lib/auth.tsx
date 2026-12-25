import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.ts';

export interface Me {
  id: number;
  name: string;
  email: string;
  current_workspace_id: number;
  role: 'admin' | 'editor' | 'viewer';
  /** Added by an admin (or password reset): choose a password before using the app. */
  must_change_password: boolean;
  team: { id: number; name: string; role: string } | null;
}

export interface DemoLogin { email: string; password: string }
interface AuthStatus { needs_setup: boolean; authenticated: boolean; demo?: DemoLogin | null }

interface AuthState {
  me: Me | null;
  loading: boolean;
  needsSetup: boolean;
  /** Set when this install runs on demo data (npm run demo): the login to use. */
  demo: DemoLogin | null;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({ me: null, loading: true, needsSetup: false, demo: null, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['auth-status'], queryFn: () => api.get('/api/auth/status').then((r) => r.data as AuthStatus) });
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get('/api/users').then((r) => r.data as Me),
    enabled: !!status.data?.authenticated,
    retry: false,
  });

  useEffect(() => {
    const h = () => { qc.setQueryData<AuthStatus>(['auth-status'], (old) => ({ ...old, needs_setup: false, authenticated: false })); qc.removeQueries({ queryKey: ['me'] }); };
    window.addEventListener('kinetic:unauthorized', h);
    return () => window.removeEventListener('kinetic:unauthorized', h);
  }, [qc]);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['auth-status'] });
    await qc.invalidateQueries({ queryKey: ['me'] });
  };

  return (
    <AuthContext.Provider value={{
      me: status.data?.authenticated ? me.data ?? null : null,
      loading: status.isLoading || (!!status.data?.authenticated && me.isLoading),
      needsSetup: !!status.data?.needs_setup,
      demo: status.data?.demo ?? null,
      refresh,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
