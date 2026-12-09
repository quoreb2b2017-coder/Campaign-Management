'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sidebar, Topbar } from '@/components/app-shell';
import { NavProgress } from '@/components/nav-progress';
import { MeProvider, useMeQuery } from '@/lib/auth';
import { cn } from '@/lib/utils';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data: me, isLoading, isError } = useMeQuery();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem('lm.sidebar') === '1'); } catch {}
  }, []);
  useEffect(() => {
    if (isError) router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  }, [isError, me, router]);
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem('lm.sidebar', c ? '0' : '1'); } catch {} return !c; });
  useEffect(() => {
    // Ctrl/Cmd + B toggles the sidebar, like most editors.
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggle(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isLoading || !me) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex animate-fade-in flex-col items-center gap-4">
          <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 via-brand-500 to-brand-700 text-lg font-bold text-white shadow-[0_10px_30px_-8px_rgba(56,189,248,0.6)]">
            L
            <span className="absolute -inset-1.5 animate-spin rounded-[20px] border-2 border-transparent border-t-brand-400/70" aria-label="Loading" />
          </div>
          <p className="text-xs font-medium text-slate-400">Loading Leadsmatics…</p>
        </div>
      </div>
    );
  }
  return (
    <MeProvider value={me}>
      <Suspense>
        <NavProgress />
        <Sidebar collapsed={collapsed} onToggle={toggle} />
      </Suspense>
      <div className={cn('min-h-screen transition-[padding] duration-300 ease-smooth', collapsed ? 'pl-[76px]' : 'pl-[268px]')}>
        <Suspense>
          <Topbar />
        </Suspense>
        <main className="mx-auto max-w-[1600px] px-6 py-7 animate-rise-in">
          <Suspense>{children}</Suspense>
        </main>
      </div>
    </MeProvider>
  );
}
