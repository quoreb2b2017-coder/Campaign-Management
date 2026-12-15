/**
 * Shared field surface: soft resting border, gentle hover, a calm brand ring on focus.
 * Only border/shadow/background animate, so typing never feels laggy.
 */
export const field =
  'flex w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 shadow-soft outline-none ' +
  'transition-[border-color,box-shadow,background-color] duration-200 ease-smooth ' +
  'placeholder:text-slate-400 hover:border-slate-300 ' +
  'focus:border-brand-500 focus:shadow-focus focus:hover:border-brand-500 ' +
  'aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:shadow-[0_0_0_4px_rgba(239,68,68,0.12)] ' +
  'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 disabled:shadow-none read-only:bg-slate-50/60';
