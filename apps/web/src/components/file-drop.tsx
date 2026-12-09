'use client';

import { UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { fmtBytes } from '@/lib/format';

/** Drag-and-drop or click-to-pick file input. */
export function FileDrop({ file, onFile, accept, hint }: { file: File | null; onFile: (f: File | null) => void; accept?: string; hint?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onClick={() => ref.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
      className={cn('flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors', over ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50')}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && ref.current?.click()}
    >
      <UploadCloud className="mb-2 h-6 w-6 text-slate-400" />
      {file ? (
        <p className="text-sm font-medium text-slate-800">{file.name} <span className="font-normal text-slate-500">· {fmtBytes(file.size)}</span></p>
      ) : (
        <p className="text-sm text-slate-600"><span className="font-medium text-brand-700">Choose a file</span> or drag it here</p>
      )}
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
    </div>
  );
}
