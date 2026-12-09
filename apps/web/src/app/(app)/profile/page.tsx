'use client';

import { ChangePasswordForm } from '@/components/change-password-form';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DefinitionList } from '@/components/ui/misc';
import { useMe } from '@/lib/auth';
import { PermissionDef, PermissionKey, PERMISSIONS, SCOPE_LABELS } from '@leadsmatics/contracts';

export default function ProfilePage() {
  const me = useMe();
  return (
    <>
      <PageHeader title="My profile" />
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <CardHeader title="Account" />
            <CardBody><DefinitionList items={[['Name', me.fullName], ['Email', me.email], ['Roles', me.roles.map((r) => r.name).join(', ')], ['Teams', me.teamIds.length]]} /></CardBody>
          </Card>
          <Card id="password">
            <CardHeader title="Change password" description="At least 12 characters. Other sessions are signed out." />
            <CardBody className="max-w-sm"><ChangePasswordForm /></CardBody>
          </Card>
        </div>
        <Card>
          <CardHeader title="What you can do" description="From your roles. Administrators manage these in Roles & permissions." />
          <ul className="max-h-[560px] divide-y divide-slate-100 overflow-y-auto">
            {(PERMISSIONS as readonly PermissionDef[]).filter((p) => me.permissions[p.key as PermissionKey]).map((p) => (
              <li key={p.key} className="flex items-center justify-between px-4 py-2 text-sm"><span>{p.label}<span className="ml-2 text-xs text-slate-400">{p.module}</span></span>{p.scoped && <Badge tone="blue">{SCOPE_LABELS[me.permissions[p.key as PermissionKey]!]}</Badge>}</li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
