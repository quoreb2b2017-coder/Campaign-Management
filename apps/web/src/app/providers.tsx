'use client';

import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast, Toaster } from 'sonner';
import { ApiError, errorMessage } from '@/lib/api';

declare module '@tanstack/react-query' {
  interface Register {
    /** silent: the screen shows this mutation's errors itself, so no toast (and no "Saving…" toast). */
    mutationMeta: { silent?: boolean };
  }
}

/** A save that takes longer than this gets a "Saving…" toast, so the click always gets feedback. */
const SLOW_MS = 700;
const slowTimers = new Map<number, ReturnType<typeof setTimeout>>();
const pendingToastId = (id: number) => `pending-${id}`;

function clearPending(id: number) {
  const t = slowTimers.get(id);
  if (t) clearTimeout(t);
  slowTimers.delete(id);
  toast.dismiss(pendingToastId(id));
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        mutationCache: new MutationCache({
          onMutate: (_vars, mutation) => {
            if (mutation.meta?.silent) return;
            const id = mutation.mutationId;
            slowTimers.set(id, setTimeout(() => toast.loading('Saving…', { id: pendingToastId(id) }), SLOW_MS));
          },
          onSettled: (_data, _error, _vars, _res, mutation) => clearPending(mutation.mutationId),
          // Safety net: any action that fails without its own error handling still shows a toast.
          onError: (error, _vars, _res, mutation) => {
            if (mutation.options.onError || mutation.meta?.silent) return;
            const msg = errorMessage(error);
            toast.error(msg, { id: msg });
          },
        }),
        defaultOptions: {
          queries: {
            // Data counts as fresh for 30s: moving between pages reuses it instantly instead of refetching.
            staleTime: 30_000,
            gcTime: 10 * 60_000,
            refetchOnWindowFocus: false,
            retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
            retryDelay: (n) => Math.min(400 * 2 ** n, 3000),
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster
        position="top-right"
        closeButton
        visibleToasts={4}
        duration={4500}
        gap={10}
        offset={{ top: 76, right: 20 }}
        mobileOffset={{ top: 12, right: 12, left: 12 }}
        className="lm-toaster"
        icons={{
          success: <CheckCircle2 />,
          error: <XCircle />,
          warning: <AlertTriangle />,
          info: <Info />,
          loading: <Loader2 className="animate-spin" />,
          close: <X />,
        }}
      />
    </QueryClientProvider>
  );
}
