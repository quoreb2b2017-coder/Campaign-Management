import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Accent = 'brand' | 'sky' | 'emerald' | 'amber' | 'rose' | 'violet' | 'slate';

/** Icons stay neutral; colour is kept for states that need attention. */
const NEUTRAL = { tile: 'bg-slate-50 text-slate-500 ring-slate-200', ring: 'hover:border-slate-300' };
export const ACCENTS: Record<Accent, { tile: string; ring: string }> = {
  brand: NEUTRAL,
  sky: NEUTRAL,
  emerald: NEUTRAL,
  violet: NEUTRAL,
  slate: NEUTRAL,
  amber: { tile: 'bg-amber-50 text-amber-600 ring-amber-200', ring: 'hover:border-amber-300' },
  rose: { tile: 'bg-red-50 text-red-600 ring-red-200', ring: 'hover:border-red-300' },
};

export function KpiCard({
  label,
  value,
  sub,
  href,
  tone,
  icon: Icon,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  href?: string;
  tone?: 'default' | 'warn' | 'good';
  icon?: React.ComponentType<{ className?: string }>;
  accent?: Accent;
}) {
  const a = tone === 'warn' ? ACCENTS.amber : ACCENTS.slate;
  const body = (
    <div
      className={cn(
        'group relative h-full overflow-hidden rounded-xl border bg-white p-4 shadow-card transition-[box-shadow,transform,border-color] duration-300 ease-smooth',
        href && cn('hover:-translate-y-0.5 hover:shadow-lift', a.ring),
        tone === 'warn' ? 'border-amber-200/80' : 'border-slate-200/80',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        {Icon ? (
          <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition-transform duration-300 ease-smooth group-hover:scale-110', a.tile)}>
            <Icon className="h-4 w-4" />
          </span>
        ) : href ? (
          <ArrowUpRight className="h-4 w-4 text-slate-300 transition-[color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-600" />
        ) : null}
      </div>
      <p className={cn('text-[26px] font-semibold leading-none tabular-nums tracking-tight text-slate-900', Icon ? 'mt-1' : 'mt-3')}>{value}</p>
      {sub && <p className="mt-2 text-xs text-slate-500">{sub}</p>}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{body}</Link> : body;
}

export function KpiStrip({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6', className)}>{children}</div>;
}
