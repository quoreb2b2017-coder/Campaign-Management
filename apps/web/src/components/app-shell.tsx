'use client';

import * as Popover from '@radix-ui/react-popover';
import { useIsFetching, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Bell, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, KeyRound, Loader2, LogOut, Search, User, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useCan, useMe, useSignOut } from '@/lib/auth';
import { fmtRelative } from '@/lib/format';
import { NAV, NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from './ui/menu';

function useVisibleNav(): NavItem[] {
  const can = useCan();
  return useMemo(
    () =>
      NAV.filter((n) => !n.anyOf || n.anyOf.some((p) => can(p)))
        .map((n) => ({ ...n, children: n.children?.filter((c) => !c.perm || (Array.isArray(c.perm) ? c.perm.some((p) => can(p)) : can(c.perm))) }))
        .filter((n) => !n.children || n.children.length > 0),
    [can],
  );
}

function isActive(pathname: string, search: string, href: string) {
  const [path, query] = href.split('?');
  if (query) return pathname === path && search.includes(query);
  if (path === '/campaigns') return pathname === '/campaigns' && !search.includes('group=');
  if (path === '/delivery') return pathname === '/delivery' || (/^\/delivery\/[0-9a-f-]{36}/.test(pathname));
  if (path === '/reports') return pathname === '/reports';
  if (path === '/distribution') return pathname === '/distribution' && !search.includes('tab=');
  if (path === '/audience') return pathname === '/audience';
  if (path === '/data-intelligence') return pathname === '/data-intelligence';
  if (path === '/data-intelligence/projects') return pathname.startsWith('/data-intelligence/projects');
  if (path === '/data-intelligence/imports') return pathname === '/data-intelligence/imports';
  if (path === '/data-intelligence/mapping') return pathname.startsWith('/data-intelligence/mapping') || /^\/data-intelligence\/imports\/[0-9a-f-]{36}/.test(pathname);
  if (path === '/clients') return pathname === '/clients' || pathname.startsWith('/clients/');
  if (path === '/end-clients') return pathname === '/end-clients' || pathname.startsWith('/end-clients/');
  return pathname === path || pathname.startsWith(path + '/');
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const nav = useVisibleNav();
  const me = useMe();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // The link just clicked, shown as active straight away while its page loads.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [pathname, search]);
  const on = (href: string) => (pending ? pending === href : isActive(pathname, search, href));
  const click = (href: string) => () => {
    if (!isActive(pathname, search, href)) setPending(href);
  };
  const spinner = <Loader2 className="ml-auto h-3.5 w-3.5 shrink-0 animate-spin text-sky-300/80" />;

  useEffect(() => {
    // Keep the section of the current page expanded.
    const cur = nav.find((n) => n.children?.some((c) => isActive(pathname, search, c.href)) || (n.href && isActive(pathname, search, n.href)));
    if (cur) setOpen((o) => (o[cur.key] ? o : { ...o, [cur.key]: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, search]);

  const sections = useMemo(() => {
    const out: Array<{ name: string; items: NavItem[] }> = [];
    // One group per section name, in order of first appearance, even when its items are not next to each other.
    for (const n of nav) {
      const sec = out.find((s) => s.name === n.section);
      if (sec) sec.items.push(n);
      else out.push({ name: n.section, items: [n] });
    }
    return out;
  }, [nav]);

  const itemClass = (active: boolean | undefined, parent = false) =>
    cn(
      'group relative flex w-full items-center gap-3 rounded-xl text-[13px] font-medium outline-none transition-[background-color,color,box-shadow] duration-200 ease-smooth focus-visible:ring-2 focus-visible:ring-sky-400/50',
      collapsed ? 'mx-auto h-10 w-10 justify-center' : 'h-10 px-3',
      active && !parent
        ? 'bg-gradient-to-r from-white/[0.12] to-white/[0.04] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.25)]'
        : active && parent
          ? collapsed ? 'bg-white/[0.10] text-white' : 'text-white'
          : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100',
    );
  const indicator = (active: boolean | undefined) =>
    !collapsed && (
      <span
        className={cn(
          'absolute -left-3 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-gradient-to-b from-sky-300 to-brand-400 shadow-[0_0_12px_rgba(56,189,248,0.6)] transition-all duration-300 ease-smooth',
          active ? 'opacity-100' : 'h-0 opacity-0',
        )}
      />
    );
  const iconWrap = (Icon: NavItem['icon'], active: boolean | undefined) => (
    <Icon className={cn('h-[18px] w-[18px] shrink-0 transition-[color,transform] duration-200 ease-smooth group-hover:scale-[1.06]', active ? 'text-sky-300' : 'text-slate-500 group-hover:text-slate-200')} />
  );

  return (
    <aside
      className={cn(
        'sidebar-surface fixed inset-y-0 left-0 z-30 flex flex-col border-r border-white/[0.06] text-slate-300 transition-[width] duration-300 ease-smooth',
        collapsed ? 'w-[76px]' : 'w-[268px]',
      )}
    >
      {/* Brand */}
      <div className={cn('flex h-16 shrink-0 items-center gap-3', collapsed ? 'justify-center px-0' : 'px-5')}>
        <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 via-brand-500 to-brand-700 text-[15px] font-bold text-white shadow-[0_6px_20px_-6px_rgba(56,189,248,0.6),inset_0_1px_0_rgba(255,255,255,0.3)]">
          L
        </div>
        {!collapsed && (
          <div className="min-w-0 animate-fade-in leading-tight">
            <p className="truncate text-[15px] font-semibold tracking-tight text-white">Leadsmatics</p>
            <p className="truncate text-2xs text-slate-400">Quore B2B Marketing</p>
          </div>
        )}
      </div>
      <div className="mx-4 h-px bg-gradient-to-r from-transparent via-white/[0.08] to-transparent" />

      {/* Navigation */}
      <nav className="sidebar-scroll flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4 pt-3" aria-label="Main">
        {sections.map((sec, si) => (
          <div key={sec.name} className={si > 0 ? 'mt-5' : ''}>
            {collapsed ? (
              si > 0 && <div className="mx-3 mb-3 h-px bg-white/[0.07]" />
            ) : (
              <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500/90">{sec.name}</p>
            )}
            <div className="space-y-1">
              {sec.items.map((item) => {
                const active = item.href ? on(item.href) : item.children?.some((c) => on(c.href));
                if (!item.children) {
                  return (
                    <Link key={item.key} href={item.href!} onClick={click(item.href!)} title={collapsed ? item.label : undefined} className={itemClass(active)} aria-current={active ? 'page' : undefined}>
                      {indicator(active)}
                      {iconWrap(item.icon, active)}
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {!collapsed && pending === item.href && spinner}
                    </Link>
                  );
                }
                const expanded = !!open[item.key] && !collapsed;
                return (
                  <div key={item.key}>
                    <button
                      onClick={() => (collapsed ? onToggle() : setOpen((o) => ({ ...o, [item.key]: !o[item.key] })))}
                      title={collapsed ? item.label : undefined}
                      className={itemClass(active, true)}
                      aria-expanded={expanded}
                    >
                      {indicator(active && !expanded)}
                      {iconWrap(item.icon, active)}
                      {!collapsed && (
                        <>
                          <span className="flex-1 truncate text-left">{item.label}</span>
                          <ChevronDown className={cn('h-3.5 w-3.5 text-slate-500 transition-transform duration-300 ease-smooth', expanded && 'rotate-180 text-slate-300')} />
                        </>
                      )}
                    </button>
                    {!collapsed && (
                      <div className={cn('grid transition-[grid-template-rows,opacity] duration-300 ease-smooth', expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
                        <div className="overflow-hidden">
                          <div className="relative mb-1 ml-[23px] mt-1 space-y-0.5 border-l border-white/[0.08] pl-3">
                            {item.children.map((c) => {
                              const sel = on(c.href);
                              return (
                                <Link
                                  key={c.href}
                                  href={c.href}
                                  onClick={click(c.href)}
                                  tabIndex={expanded ? 0 : -1}
                                  aria-current={sel ? 'page' : undefined}
                                  className={cn(
                                    'relative flex h-8 items-center gap-2 rounded-lg px-2.5 text-[13px] outline-none transition-[background-color,color,padding] duration-200 ease-smooth focus-visible:ring-2 focus-visible:ring-sky-400/50',
                                    sel ? 'bg-white/[0.09] font-medium text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:pl-3 hover:text-slate-100',
                                  )}
                                >
                                  <span
                                    className={cn(
                                      'absolute -left-[15.5px] h-1.5 w-1.5 rounded-full ring-[3px] ring-[#0d1526] transition-all duration-300',
                                      sel ? 'scale-100 bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]' : 'scale-0 bg-transparent',
                                    )}
                                  />
                                  <span className="truncate">{c.label}</span>
                                  {pending === c.href && spinner}
                                </Link>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* User + collapse */}
      <div className="shrink-0 border-t border-white/[0.06] p-3">
        <Link
          href="/profile"
          title={collapsed ? `${me.fullName} · Profile` : undefined}
          className={cn(
            'group mb-2 flex items-center gap-3 rounded-xl transition-colors duration-200 hover:bg-white/[0.06]',
            collapsed ? 'justify-center p-1.5' : 'bg-white/[0.03] p-2 ring-1 ring-inset ring-white/[0.05]',
          )}
        >
          <span className="relative">
            <Avatar name={me.fullName} className="h-9 w-9 bg-gradient-to-br from-slate-600 to-slate-700 text-xs text-white ring-white/10" />
            <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-[#0c1424]" aria-label="Online" />
          </span>
          {!collapsed && (
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13px] font-medium text-white">{me.fullName}</span>
              <span className="block truncate text-2xs text-slate-400">{me.roles.map((r) => r.name).join(', ') || me.email}</span>
            </span>
          )}
          {!collapsed && <ChevronRight className="h-3.5 w-3.5 text-slate-500 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-slate-300" />}
        </Link>
        <button
          onClick={onToggle}
          className="flex h-9 w-full items-center justify-center gap-2 rounded-xl text-xs font-medium text-slate-500 transition-colors duration-200 hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar  (Ctrl + B)' : 'Collapse sidebar  (Ctrl + B)'}
        >
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : (<><ChevronsLeft className="h-4 w-4" />Collapse<kbd className="ml-auto rounded border border-white/10 px-1 text-[10px] text-slate-500">Ctrl B</kbd></>)}
        </button>
      </div>
    </aside>
  );
}

/** Initials on a quiet neutral chip. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name.split(' ').filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-slate-100 font-semibold text-slate-700 ring-1 ring-inset ring-slate-200', className)}>{initials}</span>;
}

function CommandPalette({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const router = useRouter();
  const nav = useVisibleNav();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data } = useQuery({ queryKey: ['search', debounced], queryFn: () => api.get(`/search?q=${encodeURIComponent(debounced)}`), enabled: open && debounced.trim().length >= 2 });
  const go = (href: string) => {
    setOpen(false);
    setQ('');
    router.push(href);
  };
  const pages = nav.flatMap((n) => (n.children ? n.children.map((c) => ({ label: `${n.label} › ${c.label}`, href: c.href })) : [{ label: n.label, href: n.href! }]));
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex animate-fade-in items-start justify-center bg-slate-950/40 pt-[12vh] backdrop-blur-[2px]" onClick={() => setOpen(false)}>
      <Command className="w-full max-w-xl animate-pop-in overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-pop" onClick={(e) => e.stopPropagation()} shouldFilter={false} label="Search">
        <div className="flex items-center gap-2 border-b border-slate-100 px-4">
          <Search className="h-4 w-4 text-slate-400" />
          <Command.Input autoFocus value={q} onValueChange={setQ} placeholder="Search campaigns, leads, clients or jump to a page…" className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-400" />
          <kbd className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-2xs font-medium text-slate-500">Esc</kbd>
        </div>
        <Command.List className="max-h-[50vh] overflow-y-auto p-2">
          <Command.Empty className="px-3 py-6 text-center text-sm text-slate-500">No matches</Command.Empty>
          {data?.campaigns?.length > 0 && (
            <Command.Group heading="Campaigns" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-slate-400">
              {data.campaigns.map((c: any) => <PaletteItem key={c.id} onSelect={() => go(`/campaigns/${c.id}`)}><span className="font-mono text-xs text-slate-500">{c.code}</span>{c.name}</PaletteItem>)}
            </Command.Group>
          )}
          {data?.leads?.length > 0 && (
            <Command.Group heading="Leads" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-slate-400">
              {data.leads.map((l: any) => <PaletteItem key={l.id} onSelect={() => go(`/leads/${l.id}`)}><span className="font-mono text-xs text-slate-500">{l.code}</span>{l.name} <span className="text-slate-400">· {l.campaign}</span></PaletteItem>)}
            </Command.Group>
          )}
          {data?.clients?.length > 0 && (
            <Command.Group heading="Clients" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-slate-400">
              {data.clients.map((c: any) => <PaletteItem key={c.id} onSelect={() => go(`/clients/${c.id}`)}>{c.name}</PaletteItem>)}
            </Command.Group>
          )}
          <Command.Group heading="Go to" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-slate-400">
            {pages.filter((p) => !q || p.label.toLowerCase().includes(q.toLowerCase())).slice(0, 12).map((p) => <PaletteItem key={p.href} onSelect={() => go(p.href)}>{p.label}</PaletteItem>)}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}

function PaletteItem({ children, onSelect }: { children: React.ReactNode; onSelect: () => void }) {
  return <Command.Item onSelect={onSelect} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2.5 text-sm text-slate-700 transition-colors duration-100 data-[selected=true]:bg-brand-50 data-[selected=true]:text-brand-800">{children}</Command.Item>;
}

function Notifications() {
  const qc = useQueryClient();
  const router = useRouter();
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/notifications'), refetchInterval: 30_000 });
  const read = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => { toast.success('All notifications marked as read'); qc.invalidateQueries({ queryKey: ['notifications'] }); } });
  const unread = data?.unread ?? 0;
  return (
    <Popover.Root>
      <Popover.Trigger className="relative flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 outline-none transition-colors duration-200 hover:bg-slate-100 hover:text-slate-800 focus-visible:shadow-focus data-[state=open]:bg-slate-100 data-[state=open]:text-slate-800" aria-label={`Notifications (${unread} unread)`}>
        <Bell className={cn('h-[18px] w-[18px]', unread > 0 && 'origin-top animate-bell')} />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex">
            <span className="absolute inline-flex h-full w-full animate-live-ping rounded-full bg-red-400" />
            <span className="relative flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white ring-2 ring-white">{unread > 9 ? '9+' : unread}</span>
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-96 origin-top-right animate-pop-in overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-pop">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold">Notifications{unread > 0 && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-2xs font-semibold text-brand-700">{unread} new</span>}</p>
            {unread > 0 && <button className="text-xs font-medium text-brand-700 hover:underline" onClick={() => readAll.mutate()}>Mark all read</button>}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {!data?.items?.length && <p className="px-4 py-8 text-center text-sm text-slate-500">You are all caught up</p>}
            {data?.items?.map((n: any) => (
              <button
                key={n.id}
                onClick={() => { if (!n.readAt) read.mutate(n.id); if (n.link) router.push(n.link); }}
                className={cn('flex w-full gap-3 border-b border-slate-50 px-4 py-3 text-left transition-colors duration-150 hover:bg-slate-50', !n.readAt && 'bg-brand-50/40')}
              >
                <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-600')} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-900">{n.title}</span>
                  {n.body && <span className="mt-0.5 block truncate text-xs text-slate-500">{n.body}</span>}
                  <span className="mt-1 block text-2xs text-slate-400">{fmtRelative(n.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Connection + sync indicator so users can trust the data on screen is current. */
function LiveStatus() {
  const fetching = useIsFetching();
  const mutating = useIsMutating();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  const busy = fetching + mutating > 0;
  const state = !online ? 'offline' : busy ? 'sync' : 'live';
  const label = { offline: 'Offline', sync: 'Syncing', live: 'Live' }[state];
  return (
    <span
      className={cn(
        'hidden h-8 items-center gap-2 rounded-full px-3 text-xs font-medium ring-1 ring-inset transition-colors duration-300 sm:inline-flex',
        state === 'offline' ? 'bg-red-50 text-red-700 ring-red-200' : state === 'sync' ? 'bg-sky-50 text-sky-700 ring-sky-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200',
      )}
      title={state === 'offline' ? 'You are offline. Changes will fail until the connection returns.' : state === 'sync' ? 'Fetching the latest data…' : 'Connected. Data refreshes automatically.'}
      aria-live="polite"
    >
      {state === 'offline' ? (
        <WifiOff className="h-3.5 w-3.5" />
      ) : state === 'sync' ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-live-ping rounded-full bg-emerald-400" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
        </span>
      )}
      {label}
    </span>
  );
}

function useCurrentSection() {
  const nav = useVisibleNav();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  for (const n of nav) {
    if (n.href && isActive(pathname, search, n.href)) return { item: n, child: undefined as string | undefined };
    const c = n.children?.find((ch) => isActive(pathname, search, ch.href));
    if (c) return { item: n, child: c.label };
  }
  const loose = nav.find((n) => n.href && pathname.startsWith(n.href)) ?? nav.find((n) => n.children?.some((c) => pathname.startsWith(c.href.split('?')[0])));
  return loose ? { item: loose, child: undefined } : null;
}

export function Topbar() {
  const me = useMe();
  const signOut = useSignOut();
  const current = useCurrentSection();
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
      if (e.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const SectionIcon = current?.item.icon;
  return (
    <header className="glass sticky top-0 z-20 flex h-16 items-center gap-4 border-b border-slate-200/70 px-6">
      {current && SectionIcon && (
        <div className="hidden min-w-0 items-center gap-2.5 lg:flex">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-b from-brand-50 to-brand-100/70 text-brand-700 ring-1 ring-inset ring-brand-100">
            <SectionIcon className="h-4 w-4" />
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block text-2xs font-medium uppercase tracking-wider text-slate-400">{current.item.section}</span>
            <span className="block truncate text-[13px] font-semibold text-slate-800">
              {current.item.label}
              {current.child && <span className="font-normal text-slate-500"> · {current.child}</span>}
            </span>
          </span>
        </div>
      )}
      <button
        onClick={() => setPaletteOpen(true)}
        className="group mx-auto flex h-10 w-full max-w-lg items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-100/60 px-3.5 text-sm text-slate-400 outline-none transition-[background-color,border-color,box-shadow] duration-200 ease-smooth hover:border-slate-300 hover:bg-white hover:shadow-soft focus-visible:border-brand-500 focus-visible:shadow-focus"
      >
        <Search className="h-4 w-4 text-slate-400 transition-colors group-hover:text-slate-600" />
        <span className="flex-1 text-left">Search campaigns, leads, clients…</span>
        <kbd className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-2xs font-medium text-slate-500 shadow-sm">Ctrl K</kbd>
      </button>
      <div className="flex items-center gap-2">
        <LiveStatus />
        <Notifications />
        <div className="mx-1 h-8 w-px bg-slate-200" />
        <Menu>
          <MenuTrigger className="group flex items-center gap-2.5 rounded-xl py-1 pl-1 pr-2.5 outline-none transition-colors duration-200 hover:bg-slate-100 focus-visible:shadow-focus data-[state=open]:bg-slate-100">
            <Avatar name={me.fullName} className="h-9 w-9 text-xs" />
            <span className="hidden text-left leading-tight md:block">
              <span className="block max-w-[180px] truncate whitespace-nowrap text-[13px] font-semibold text-slate-900">{me.fullName}</span>
              <span className="block max-w-[180px] truncate text-2xs text-slate-500">{me.roles.map((r) => r.name).join(', ')}</span>
            </span>
            <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 transition-transform duration-200 group-data-[state=open]:rotate-180 md:block" />
          </MenuTrigger>
          <MenuContent>
            <MenuLabel>{me.email}</MenuLabel>
            <MenuSeparator />
            <MenuItem onSelect={() => (window.location.href = '/profile')}><User />My profile</MenuItem>
            <MenuItem onSelect={() => (window.location.href = '/profile#password')}><KeyRound />Change password</MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={signOut}><LogOut />Sign out</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      <CommandPalette open={paletteOpen} setOpen={setPaletteOpen} />
    </header>
  );
}
