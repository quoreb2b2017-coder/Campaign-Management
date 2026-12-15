'use client';

import * as P from '@radix-ui/react-popover';
import { Check, ChevronDown, Search } from 'lucide-react';
import { Children, forwardRef, Fragment, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { field } from './field';

/**
 * Drop-in replacement for <select>: same props, same <option>/<optgroup> children, same onChange(e.target.value),
 * and it still works with react-hook-form's register(). A hidden native <select> holds the value and fires the
 * change event; the visible part is a styled button and a searchable list that opens in a popover.
 */

type Opt = { value: string; label: React.ReactNode; text: string; disabled: boolean; group?: string };

const SEARCH_FROM = 9; // show a search box when the list has at least this many options

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

function collect(children: React.ReactNode, group?: string, out: Opt[] = []): Opt[] {
  Children.forEach(children, (node) => {
    if (!isValidElement(node)) return;
    const child = node as React.ReactElement<any>;
    if (child.type === Fragment) return void collect(child.props.children, group, out);
    if (child.type === 'optgroup') return void collect(child.props.children, child.props.label, out);
    if (child.type === 'option') {
      const text = textOf(child.props.children);
      out.push({ value: String(child.props.value ?? text), label: child.props.children, text, disabled: !!child.props.disabled || !!child.props.hidden, group });
    }
  });
  return out;
}

const valueDesc = () => Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;
const indexDesc = () => Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')!;

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, value, defaultValue, disabled, id, style, title, multiple, 'aria-label': ariaLabel, 'aria-invalid': ariaInvalid, 'aria-describedby': ariaDescribedBy, ...rest },
  ref,
) {
  const nativeRef = useRef<HTMLSelectElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const autoId = useId();
  const listId = `${autoId}-list`;

  const options = useMemo(() => collect(children), [children]);
  const controlled = value !== undefined;
  const [inner, setInner] = useState<string>(defaultValue != null ? String(defaultValue) : '');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [container, setContainer] = useState<HTMLElement | null>(null);

  const setRefs = useCallback(
    (el: HTMLSelectElement | null) => {
      nativeRef.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );

  // Uncontrolled use (react-hook-form register, reset, setValue): follow every write to the native select.
  useLayoutEffect(() => {
    const el = nativeRef.current;
    if (!el) return;
    const sync = () => setInner(valueDesc().get!.call(el));
    const vd = valueDesc();
    const sd = indexDesc();
    Object.defineProperty(el, 'value', { configurable: true, get: () => vd.get!.call(el), set: (v) => (vd.set!.call(el, v), sync()) });
    Object.defineProperty(el, 'selectedIndex', { configurable: true, get: () => sd.get!.call(el), set: (v) => (sd.set!.call(el, v), sync()) });
    el.focus = () => triggerRef.current?.focus();
    const form = el.form;
    const onReset = () => setTimeout(sync);
    el.addEventListener('change', sync);
    form?.addEventListener('reset', onReset);
    sync();
    return () => {
      delete (el as any).value;
      delete (el as any).selectedIndex;
      delete (el as any).focus;
      el.removeEventListener('change', sync);
      form?.removeEventListener('reset', onReset);
    };
  }, []);

  // Options that arrive later can change what the native select holds.
  useEffect(() => {
    const el = nativeRef.current;
    if (!controlled && el && el.value !== inner) setInner(el.value);
  });

  const current = controlled ? String(value) : inner;
  // Like a native select: a value with no matching option shows the first option.
  const selected = options.find((o) => o.value === current) ?? options.find((o) => !o.disabled);
  const selectedValue = selected?.value;

  const searchable = options.length >= SEARCH_FROM;
  const q = query.trim().toLowerCase();
  const visible = q ? options.filter((o) => o.text.toLowerCase().includes(q) || (o.group ?? '').toLowerCase().includes(q)) : options;

  const choose = (o: Opt) => {
    const el = nativeRef.current;
    setOpen(false);
    if (!el || o.disabled) return;
    if (o.value !== el.value || o.value !== selectedValue) {
      valueDesc().set!.call(el, o.value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  };

  const openList = (next = true) => {
    if (disabled) return;
    if (next) {
      setContainer((triggerRef.current?.closest('[role="dialog"]') as HTMLElement | null) ?? null);
      setQuery('');
      setActive(Math.max(0, options.findIndex((o) => o.value === selectedValue)));
    }
    setOpen(next);
  };

  // Keep the highlighted row in view.
  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [active, open, query]);

  useEffect(() => setActive(visible.length ? Math.max(0, visible.findIndex((o) => !o.disabled)) : -1), [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = (from: number, dir: 1 | -1) => {
    if (!visible.length) return -1;
    let i = from;
    for (let n = 0; n < visible.length; n++) {
      i = (i + dir + visible.length) % visible.length;
      if (!visible[i].disabled) return i;
    }
    return from;
  };

  const typeahead = useRef({ text: '', at: 0 });
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => step(a, 1)));
    else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => step(a, -1)));
    else if (e.key === 'Home') (e.preventDefault(), setActive(step(-1, 1)));
    else if (e.key === 'End') (e.preventDefault(), setActive(step(visible.length, -1)));
    else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault();
      if (visible[active]) choose(visible[active]);
    } else if (e.key === 'Tab') setOpen(false);
    else if (!searchable && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      const t = typeahead.current;
      const now = Date.now();
      t.text = now - t.at < 600 ? t.text + e.key.toLowerCase() : e.key.toLowerCase();
      t.at = now;
      const hit = visible.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(t.text));
      if (hit >= 0) setActive(hit);
    }
  };

  if (multiple) {
    return (
      <select ref={ref} multiple id={id} disabled={disabled} value={value} defaultValue={defaultValue} aria-label={ariaLabel} className={cn(field, 'py-1.5', className)} {...rest}>
        {children}
      </select>
    );
  }

  let lastGroup: string | undefined;

  return (
    <>
      <select
        ref={setRefs}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0 [clip:rect(0,0,0,0)]"
        {...rest}
      >
        {children}
      </select>
      <P.Root open={open} onOpenChange={openList}>
        <P.Trigger asChild>
          <button
            ref={triggerRef}
            type="button"
            id={id}
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-label={ariaLabel}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedBy}
            title={title ?? selected?.text}
            disabled={disabled}
            style={style}
            onKeyDown={(e) => {
              if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
                e.preventDefault();
                openList(true);
              }
            }}
            className={cn(
              field,
              'group h-10 cursor-pointer items-center justify-between gap-2 pr-2.5 text-left',
              'data-[state=open]:border-brand-500 data-[state=open]:shadow-focus',
              className,
            )}
          >
            <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-slate-400')}>{selected ? selected.label : 'Select…'}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ease-smooth group-hover:text-slate-500 group-data-[state=open]:rotate-180 group-data-[state=open]:text-brand-500" aria-hidden />
          </button>
        </P.Trigger>
        <P.Portal container={container ?? undefined}>
          <P.Content
            align="start"
            sideOffset={6}
            collisionPadding={12}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              (searchable ? searchRef.current : listRef.current)?.focus();
            }}
            onKeyDown={onListKey}
            style={{ minWidth: 'var(--radix-popover-trigger-width)' }}
            className="z-[60] flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-max max-w-[min(28rem,calc(100vw-2rem))] origin-[var(--radix-popover-content-transform-origin)] flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-pop animate-pop-in"
          >
            {searchable && (
              <div className="flex items-center gap-2 border-b border-slate-100 px-3">
                <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search…"
                  aria-label="Search options"
                  aria-controls={listId}
                  aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                  className="h-10 w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
                />
              </div>
            )}
            <div ref={listRef} id={listId} role="listbox" tabIndex={-1} aria-label={ariaLabel} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} className="overflow-y-auto overscroll-contain p-1.5 outline-none">
              {visible.length === 0 && <div className="px-2.5 py-6 text-center text-sm text-slate-400">No matches</div>}
              {visible.map((o, i) => {
                const header = o.group !== lastGroup && o.group ? o.group : null;
                lastGroup = o.group;
                const isSel = o.value === selectedValue;
                return (
                  <Fragment key={`${o.group ?? ''}:${o.value}:${i}`}>
                    {header && <div className={cn('px-2.5 pb-1 pt-2 text-2xs font-semibold uppercase tracking-wide text-slate-400', i > 0 && 'mt-1 border-t border-slate-100 pt-2.5')}>{header}</div>}
                    <div
                      id={`${listId}-${i}`}
                      data-index={i}
                      role="option"
                      aria-selected={isSel}
                      aria-disabled={o.disabled || undefined}
                      onPointerMove={() => !o.disabled && active !== i && setActive(i)}
                      onClick={() => choose(o)}
                      className={cn(
                        'flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors duration-100',
                        o.group && 'pl-4',
                        i === active && !o.disabled ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                        isSel && 'font-medium text-brand-700',
                        o.disabled && 'cursor-not-allowed opacity-45',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      <Check className={cn('h-4 w-4 shrink-0 text-brand-600', !isSel && 'invisible')} aria-hidden />
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </P.Content>
        </P.Portal>
      </P.Root>
    </>
  );
});
