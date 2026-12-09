import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

export function PageHeader({ title, description, actions, crumbs, meta }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; crumbs?: Array<{ label: string; href?: string }>; meta?: React.ReactNode }) {
  return (
    <div className="mb-6">
      {crumbs && (
        <nav className="mb-3 flex items-center gap-1 text-xs text-slate-500" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3 w-3 text-slate-300" />}
              {c.href ? (
                <Link href={c.href} className="rounded-md px-1.5 py-0.5 transition-colors hover:text-slate-900">{c.label}</Link>
              ) : (
                <span className="px-1.5 py-0.5 font-medium text-slate-700">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {description && <p className="mt-1.5 max-w-3xl text-sm text-slate-500">{description}</p>}
          {meta && <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-900">
        {children}
      </h2>
      {action}
    </div>
  );
}
