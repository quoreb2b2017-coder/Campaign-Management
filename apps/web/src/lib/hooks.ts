'use client';

import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { api } from './api';

export interface DirectoryUser { id: string; fullName: string; email: string }

/** Active users for pickers, optionally filtered by role keys. */
export function useDirectory(roles?: string) {
  return useQuery<DirectoryUser[]>({ queryKey: ['directory', roles ?? ''], queryFn: () => api.get(`/admin/directory${roles ? `?role=${roles}` : ''}`), staleTime: 300_000 });
}

/** Reads and writes URL search params, so filters and tabs survive reloads and can be shared as links. */
export function useUrlState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const get = useCallback((k: string, d = '') => params.get(k) ?? d, [params]);
  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>) => {
      const p = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === '') p.delete(k);
        else p.set(k, String(v));
      }
      router.replace(`${pathname}${p.toString() ? `?${p}` : ''}`, { scroll: false });
    },
    [params, pathname, router],
  );
  return { get, set };
}
