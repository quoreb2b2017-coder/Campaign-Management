'use client';

import type { EffectivePermissions, PermissionKey, Scope } from '@leadsmatics/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext } from 'react';
import { api } from './api';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  roles: Array<{ id: string; key: string | null; name: string }>;
  permissions: EffectivePermissions;
  teamIds: string[];
  mustChangePassword: boolean;
}

const MeContext = createContext<Me | null>(null);
export const MeProvider = MeContext.Provider;

export function useMeQuery() {
  return useQuery<Me>({ queryKey: ['me'], queryFn: () => api.get('/auth/me'), staleTime: 60_000, retry: false });
}

/** The signed-in user. Only used inside the authenticated shell. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe outside the app shell');
  return me;
}

export function useCan() {
  const me = useMe();
  return useCallback(
    (perm: PermissionKey | PermissionKey[]): boolean => (Array.isArray(perm) ? perm.every((p) => !!me.permissions[p]) : !!me.permissions[perm]),
    [me],
  );
}

export function useScope(perm: PermissionKey): Scope | null {
  return useMe().permissions[perm] ?? null;
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      qc.clear();
      window.location.href = '/login?signedOut=1';
    }
  };
}
