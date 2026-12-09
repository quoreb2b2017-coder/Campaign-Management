'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/** Fired by code that navigates with router.push, so the bar also shows for row clicks and buttons. */
export function startNavProgress() {
  window.dispatchEvent(new Event('lm:nav-start'));
}

/**
 * Thin bar at the top of the window that starts the moment a link is clicked and finishes when the new
 * route has rendered. Gives instant feedback while a page is loading or compiling.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const first = useRef(true);
  const safety = useRef<ReturnType<typeof setTimeout> | null>(null);

  const start = () => {
    if (timer.current) clearInterval(timer.current);
    setVisible(true);
    setWidth(12);
    // Creep towards 90% while waiting; never reach the end until the route changes.
    timer.current = setInterval(() => setWidth((w) => (w < 90 ? w + (90 - w) * 0.08 : w)), 120);
    // Safety net: never leave the bar hanging if a click did not end in a navigation.
    if (safety.current) clearTimeout(safety.current);
    safety.current = setTimeout(() => finish(), 15_000);
  };
  const finish = () => {
    if (timer.current) clearInterval(timer.current);
    if (safety.current) clearTimeout(safety.current);
    timer.current = null;
    setWidth(100);
    setTimeout(() => {
      setVisible(false);
      setWidth(0);
    }, 250);
  };

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest('a');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      start();
    };
    const onStart = () => start();
    document.addEventListener('click', onClick, true);
    window.addEventListener('lm:nav-start', onStart);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('lm:nav-start', onStart);
    };
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, search]);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px]" aria-hidden>
      <div
        className="h-full bg-sky-500 shadow-[0_0_8px_rgba(14,165,233,0.6)] transition-[width,opacity] duration-200 ease-out"
        style={{ width: `${width}%`, opacity: visible ? 1 : 0 }}
      />
    </div>
  );
}
