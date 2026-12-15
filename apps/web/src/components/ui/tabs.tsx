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
      className={cn(
        'group relative -mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-t-lg border-b-2 border-transparent px-3.5 py-2.5 text-sm font-medium text-slate-500 outline-none',
        'transition-colors duration-200 ease-smooth hover:border-slate-300 hover:bg-slate-50 hover:text-slate-800 focus-visible:shadow-focus',
        // The tab you are on: green bar, green text and a light green background.
        'data-[state=active]:border-emerald-500 data-[state=active]:bg-emerald-50 data-[state=active]:font-semibold data-[state=active]:text-emerald-700 data-[state=active]:hover:bg-emerald-50',
      )}
    >
      {children}
      {count !== undefined && <span className="rounded-full bg-slate-100 px-1.5 text-2xs font-semibold text-slate-600 transition-colors group-data-[state=active]:bg-emerald-500 group-data-[state=active]:text-white">{count}</span>}
    </T.Trigger>
  );
}
