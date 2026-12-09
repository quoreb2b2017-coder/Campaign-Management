'use client';

import { X } from 'lucide-react';
import { useState } from 'react';

/** Free-text list input (countries, titles, industries). Enter or comma adds an item. */
export function TagInput({ value, onChange, placeholder, suggestions }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; suggestions?: string[] }) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const items = raw.split(',').map((s) => s.trim()).filter(Boolean).filter((s) => !value.includes(s));
    if (items.length) onChange([...value, ...items]);
    setText('');
  };
  const listId = suggestions ? `tag-sugg-${placeholder?.replace(/\W/g, '')}` : undefined;
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 shadow-soft transition-[border-color,box-shadow] duration-200 ease-smooth hover:border-slate-300 focus-within:border-brand-500 focus-within:shadow-focus focus-within:hover:border-brand-500">
      {value.map((v) => (
        <span key={v} className="inline-flex animate-pop-in items-center gap-1 rounded-md bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-800 ring-1 ring-inset ring-brand-100">
          {v}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} className="rounded text-brand-400 transition-colors hover:text-brand-800" aria-label={`Remove ${v}`}><X className="h-3 w-3" /></button>
        </span>
      ))}
      <input
        list={listId}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text); }
          if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => text && add(text)}
        placeholder={value.length ? '' : placeholder}
        className="min-w-[120px] flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-slate-400"
      />
      {suggestions && <datalist id={listId}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
    </div>
  );
}
