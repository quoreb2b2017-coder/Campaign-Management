'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { PageHeader } from '@/components/page';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/misc';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

export default function NotificationsPage() {
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/notifications') });
  return (
    <>
      <PageHeader title="Notifications" />
      <Card>
        {!data?.items?.length ? <EmptyState title="No notifications" /> : (
          <ul className="divide-y divide-slate-100">{data.items.map((n: any) => <li key={n.id} className="px-4 py-3 text-sm"><p className="font-medium">{n.link ? <Link href={n.link} className="hover:text-brand-700">{n.title}</Link> : n.title}</p>{n.body && <p className="text-slate-600">{n.body}</p>}<p className="text-xs text-slate-400">{fmtDateTime(n.createdAt)}</p></li>)}</ul>
        )}
      </Card>
    </>
  );
}
