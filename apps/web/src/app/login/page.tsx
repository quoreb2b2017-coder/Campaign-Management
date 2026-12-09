'use client';

import { useQuery } from '@tanstack/react-query';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { Notice } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/dashboard';
  useEffect(() => {
    if (params.get('signedOut')) toast.success('You have signed out', { id: 'signed-out' });
    else if (params.get('next')) toast.info('Please sign in to continue', { id: 'sign-in-needed' });
  }, [params]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { data: oidc } = useQuery({ queryKey: ['oidc'], queryFn: () => api.get('/auth/oidc/config') });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const me = await api.post('/auth/login', { email, password });
      toast.success(`Welcome back${me.fullName ? ', ' + me.fullName.split(' ')[0] : ''}!`);
      router.replace(next.startsWith('/') ? next : '/dashboard');
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      toast.error(msg, { id: 'login-error' });
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Notice tone="red">{error}</Notice>}
      <Field label="Work email">
        <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </Field>
      <Field label="Password">
        <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      <Button type="submit" className="w-full" size="lg" loading={loading}>Sign in</Button>
      {oidc?.enabled && (
        <a href="/api/v1/auth/oidc/login" className="flex h-11 w-full items-center justify-center rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 shadow-soft transition-colors duration-200 hover:border-slate-300 hover:bg-slate-50">
          Sign in with Quore single sign-on
        </a>
      )}
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="sidebar-surface relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex">
        <div className="bg-dots pointer-events-none absolute inset-0 opacity-40 [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_70%)]" />
        <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-sky-500/20 blur-3xl" />
        <div className="relative flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 via-brand-500 to-brand-700 font-bold shadow-[0_6px_20px_-6px_rgba(56,189,248,0.6),inset_0_1px_0_rgba(255,255,255,0.3)]">L</div>
          <span className="text-lg font-semibold">Leadsmatics</span>
        </div>
        <div className="relative max-w-md animate-rise-in">
          <p className="text-3xl font-semibold leading-tight tracking-tight">Configure once, distribute intelligently, execute consistently, validate rigorously, deliver accurately.</p>
          <p className="mt-4 text-sm text-slate-400">Campaign management, distribution and lead operations for Quore B2B Marketing LLC.</p>
        </div>
        <p className="relative text-xs text-slate-500">Authorised Quore employees only. Activity is logged.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm animate-rise-in rounded-2xl border border-slate-200/70 bg-white p-8 shadow-lift">
          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          <p className="mb-6 mt-1 text-sm text-slate-500">Use your Leadsmatics account.</p>
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
