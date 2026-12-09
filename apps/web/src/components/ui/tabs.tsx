'use client';

import * as T from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

export const Tabs = T.Root;
export function TabsContent({ className, ...p }: React.ComponentProps<typeof T.Content>) {
  return <T.Content className={cn('outline-none data-[state=active]:animate-fade-in', className)} {...p} />;
}

export function TabsList({ className, children }: { className?: string; children: React.ReactNode }) {
  return <T.List className={cn('flex gap-1 overflow-x-auto border-b border-slate-200/80', className)}>{children}</T.List>;
}

export function TabsTrigger({ value, children, count }: { value: string; children: React.ReactNode; count?: number }) {
  return (
    <T.Trigger
      value={value}
      className="group relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap rounded-t-lg border-b-2 border-transparent px-3.5 py-2.5 text-sm font-medium text-slate-500 outline-none transition-colors duration-200 ease-smooth hover:border-slate-300 hover:text-slate-800 focus-visible:bg-brand-50 data-[state=active]:border-brand-600 data-[state=active]:text-brand-700"
    >
      {children}
      {count !== undefined && <span className="rounded-full bg-slate-100 px-1.5 text-2xs font-semibold text-slate-600 transition-colors group-data-[state=active]:bg-brand-100 group-data-[state=active]:text-brand-700">{count}</span>}
    </T.Trigger>
  );
}
