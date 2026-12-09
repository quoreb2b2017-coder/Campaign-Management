'use client';

import { ColumnDef, flexRender, getCoreRowModel, RowSelectionState, useReactTable, VisibilityState } from '@tanstack/react-table';
import { ChevronLeft, ChevronRight, Columns3, Inbox, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Input } from './ui/form';
import { Menu, MenuContent, MenuLabel, MenuTrigger } from './ui/menu';
import { EmptyState, Skeleton } from './ui/misc';

export interface DataTableProps<T = any> {
  columns: ColumnDef<NoInfer<T>, any>[];
  data: T[] | undefined;
  loading?: boolean;
  total?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (p: number) => void;
  onRowClick?: (row: T) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  selectable?: boolean;
  onSelectionChange?: (rows: T[]) => void;
  getRowId?: (row: T) => string;
  toolbar?: React.ReactNode;
  storageKey?: string;
  dense?: boolean;
}

/** Server-paginated table: only the current page is ever in the browser. Column visibility is remembered per table. */
export function DataTable<T = any>({ columns, data, loading, total, page = 1, pageSize = 25, onPageChange, onRowClick, emptyTitle = 'Nothing here yet', emptyDescription, selectable, onSelectionChange, getRowId, toolbar, storageKey, dense }: DataTableProps<T>) {
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [selection, setSelection] = useState<RowSelectionState>({});
  useEffect(() => {
    if (!storageKey) return;
    try {
      const v = localStorage.getItem(`lm.cols.${storageKey}`);
      if (v) setVisibility(JSON.parse(v));
    } catch {}
  }, [storageKey]);
  useEffect(() => {
    if (!storageKey) return;
    try { localStorage.setItem(`lm.cols.${storageKey}`, JSON.stringify(visibility)); } catch {}
  }, [visibility, storageKey]);

  const allColumns: ColumnDef<T, any>[] = selectable
    ? [{ id: '_select', header: ({ table }) => <input type="checkbox" className="accent-brand-600" aria-label="Select all" checked={table.getIsAllRowsSelected()} onChange={table.getToggleAllRowsSelectedHandler()} />, cell: ({ row }) => <input type="checkbox" className="accent-brand-600" aria-label="Select row" checked={row.getIsSelected()} onClick={(e) => e.stopPropagation()} onChange={row.getToggleSelectedHandler()} />, enableHiding: false, size: 32 }, ...columns]
    : columns;

  const table = useReactTable({
    data: data ?? [],
    columns: allColumns,
    getCoreRowModel: getCoreRowModel(),
    state: { columnVisibility: visibility, rowSelection: selection },
    onColumnVisibilityChange: setVisibility,
    onRowSelectionChange: setSelection,
    enableRowSelection: !!selectable,
    getRowId,
    manualPagination: true,
  });

  useEffect(() => {
    onSelectionChange?.(table.getSelectedRowModel().rows.map((r) => r.original));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);
  useEffect(() => setSelection({}), [data]);

  const pages = total !== undefined ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  const hideable = table.getAllLeafColumns().filter((c) => c.getCanHide() && typeof c.columnDef.header === 'string');

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-card">
      {(toolbar || hideable.length > 3) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/40 px-4 py-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2">{toolbar}</div>
          {hideable.length > 3 && (
            <Menu>
              <MenuTrigger asChild><Button variant="ghost" size="sm"><Columns3 />Columns</Button></MenuTrigger>
              <MenuContent>
                <MenuLabel>Show columns</MenuLabel>
                {hideable.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors hover:bg-slate-50">
                    <input type="checkbox" className="accent-brand-600" checked={c.getIsVisible()} onChange={c.getToggleVisibilityHandler()} />
                    {String(c.columnDef.header)}
                  </label>
                ))}
              </MenuContent>
            </Menu>
          )}
        </div>
      )}
      <div className="max-h-[calc(100vh-260px)] overflow-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => (
                  <th key={h.id} className="whitespace-nowrap border-b border-slate-200 px-4 py-2.5 text-left text-2xs font-semibold uppercase tracking-wider text-slate-500" style={{ width: h.column.columnDef.size !== 150 ? h.column.columnDef.size : undefined }}>
                    {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>{table.getVisibleLeafColumns().map((c) => <td key={c.id} className="border-b border-slate-100 px-4 py-3.5"><Skeleton className="h-4 w-full max-w-[160px]" /></td>)}</tr>
                ))
              : table.getRowModel().rows.map((row) => (
                  <tr key={row.id} onClick={onRowClick ? () => onRowClick(row.original) : undefined} className={cn('border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50/70', onRowClick && 'cursor-pointer hover:bg-brand-50/40 active:bg-brand-50/70', row.getIsSelected() && 'bg-brand-50/60')}>
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className={cn('px-4 align-middle text-slate-700', dense ? 'py-2' : 'py-3')}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
        {!loading && !data?.length && <EmptyState icon={Inbox} title={emptyTitle} description={emptyDescription} />}
      </div>
      {total !== undefined && onPageChange && total > 0 && (
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/40 px-4 py-2.5 text-xs text-slate-500">
          <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {new Intl.NumberFormat().format(total)}</span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page"><ChevronLeft /></Button>
            <span className="px-1">Page {page} of {pages}</span>
            <Button variant="ghost" size="icon" disabled={page >= pages} onClick={() => onPageChange(page + 1)} aria-label="Next page"><ChevronRight /></Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Search box that reports its value after the user pauses typing. */
export function SearchInput({ value, onChange, placeholder = 'Search…', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    const t = setTimeout(() => v !== value && onChange(v), 300);
    return () => clearTimeout(t);
  }, [v, value, onChange]);
  return (
    <div className={cn('relative w-full max-w-xs', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} className="h-9 pl-8" />
    </div>
  );
}
