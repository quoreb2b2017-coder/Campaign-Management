'use client';

import { useRouter } from 'next/navigation';
import { ChangePasswordForm } from '@/components/change-password-form';

export default function ChangePasswordPage() {
  const router = useRouter();
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Set a new password</h1>
        <p className="mb-5 mt-1 text-sm text-slate-500">Your password was issued by an administrator. Choose your own before continuing.</p>
        <ChangePasswordForm onDone={() => router.replace('/dashboard')} />
      </div>
    </div>
  );
}
