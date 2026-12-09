'use client';

import { SYSTEM_FIELDS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Download, GripVertical, Plus, Save, Trash2 } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

interface Row {
  clientColumn: string;
  sourceFieldKey: string | null;
  staticValue: string | null;
  transform: { dateFormat?: string; case?: 'upper' | 'lower' | 'title'; countryFormat?: 'iso2' | 'name'; phoneFormat?: 'e164' | 'digits' } | null;
  isMandatory: boolean;
}

const CATEGORIES = [...new Set(SYSTEM_FIELDS.map((f) => f.category))];
const DATE_FORMATS = ['MM/dd/yyyy', 'dd/MM/yyyy', 'yyyy-MM-dd', 'yyyy-MM-dd HH:mm'];

export default function FormatEditorPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const editable = can('delivery_schema.manage');
  const { data: s } = useQuery({ queryKey: ['delivery-schema', id], queryFn: () => api.get(`/delivery-schemas/${id}`) });
  const [versionId, setVersionId] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [fileFormat, setFileFormat] = useState('csv');
  const [pattern, setPattern] = useState('{client}_{campaign}_{date}_{batch}');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);

  const version = s?.versions.find((v: any) => v.id === versionId) ?? s?.versions[0];
  useEffect(() => {
    if (!version) return;
    setRows(version.mappings.map((m: any) => ({ ...m, transform: m.transform ?? null })));
    setFileFormat(version.fileFormat);
    setPattern(version.fileNamePattern);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version?.id]);

  const { data: sample } = useQuery({ queryKey: ['sample', version?.id], queryFn: () => api.get(`/delivery-schema-versions/${version.id}/sample?format=json`), enabled: !!version && !dirty });
  const unmapped = useMemo(() => rows.filter((r) => r.isMandatory && !r.sourceFieldKey && !r.staticValue), [rows]);
  const dupes = useMemo(() => { const seen = new Set<string>(); return rows.filter((r) => { const k = r.clientColumn.trim().toLowerCase(); if (seen.has(k)) return true; seen.add(k); return false; }).map((r) => r.clientColumn); }, [rows]);
  const usedKeys = new Set(rows.map((r) => r.sourceFieldKey).filter(Boolean));

  const update = (i: number, patch: Partial<Row>) => { setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))); setDirty(true); };
  const setT = (i: number, patch: Partial<NonNullable<Row['transform']>>) => {
    const t = { ...(rows[i].transform ?? {}), ...patch };
    Object.keys(t).forEach((k) => (t as any)[k] === '' && delete (t as any)[k]);
    update(i, { transform: Object.keys(t).length ? t : null });
  };
  const move = (from: number, to: number) => { if (to < 0 || to >= rows.length) return; const next = [...rows]; const [x] = next.splice(from, 1); next.splice(to, 0, x); setRows(next); setDirty(true); };

  const save = useMutation({
    mutationFn: () => api.post(`/delivery-schemas/${id}/versions`, { fileFormat, fileNamePattern: pattern, mappings: rows.map((r) => ({ ...r, clientColumn: r.clientColumn.trim(), staticValue: r.staticValue || null, sourceFieldKey: r.sourceFieldKey || null })) }),
    onSuccess: (r) => { toast.success(`Saved as version ${r.versionNo}${r.unmappedMandatory.length ? ' (draft: unmapped mandatory columns)' : ''}`); setDirty(false); setVersionId(r.id); qc.invalidateQueries({ queryKey: ['delivery-schema', id] }); qc.invalidateQueries({ queryKey: ['delivery-schemas'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const activate = useMutation({
    mutationFn: () => api.post(`/delivery-schema-versions/${version.id}/activate`),
    onSuccess: () => { toast.success(`Version ${version.versionNo} is active and can be attached to campaigns`); qc.invalidateQueries({ queryKey: ['delivery-schema', id] }); qc.invalidateQueries({ queryKey: ['delivery-schemas'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!s) return <Skeleton className="h-96" />;
  const frozen = !!version?.frozenAt;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Delivery formats', href: '/delivery/formats' }, { label: s.name }]}
        title={s.name}
        meta={<>{s.isTemplate && <Badge tone="brand">Template</Badge>}{s.client && <span>{s.client}</span>}{version && <><span>·</span><span>Viewing v{version.versionNo}</span><StatusBadge value={version.status} />{frozen && <Badge tone="violet">Frozen: used by a released batch</Badge>}</>}</>}
        actions={
          <>
            <Select value={version?.id ?? ''} onChange={(e) => setVersionId(e.target.value)} className="h-9 w-48" aria-label="Version">
              {s.versions.map((v: any) => <option key={v.id} value={v.id}>v{v.versionNo} · {humanize(v.status)}</option>)}
            </Select>
            {editable && <Button onClick={() => save.mutate()} disabled={!rows.length || dupes.length > 0 || rows.some((r) => !r.clientColumn.trim())} loading={save.isPending} variant={dirty ? 'primary' : 'secondary'}><Save />Save as v{(s.versions[0]?.versionNo ?? 0) + 1}</Button>}
            {editable && version && version.status !== 'active' && !dirty && <Button variant="success" onClick={() => activate.mutate()} loading={activate.isPending} disabled={unmapped.length > 0}><CheckCircle2 />Activate v{version.versionNo}</Button>}
          </>
        }
      />
      {dirty && <Notice tone="blue" className="mb-4">Unsaved changes. Saving creates a new version; existing versions (and files already delivered) never change.</Notice>}
      {unmapped.length > 0 && <Notice tone="amber" className="mb-4"><AlertTriangle className="mr-1 inline h-4 w-4" />Mandatory column(s) without a source: {unmapped.map((u) => u.clientColumn).join(', ')}. Activation is blocked until they are mapped.</Notice>}
      {dupes.length > 0 && <Notice tone="red" className="mb-4">Duplicate column names: {dupes.join(', ')}</Notice>}

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <CardHeader title="Column mapping" description="Client column (what they receive) ← Leadsmatics field (what we store). Drag rows to set the column order." actions={editable && <Button size="sm" variant="secondary" onClick={() => { setRows([...rows, { clientColumn: `Column ${rows.length + 1}`, sourceFieldKey: null, staticValue: null, transform: null, isMandatory: false }]); setDirty(true); }}><Plus />Add column</Button>} />
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>{['', '#', 'Client column', 'Leadsmatics field', 'Static / fallback', 'Transform', 'Mandatory', ''].map((h, i) => <th key={i} className="px-2 py-2 text-left font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const field = SYSTEM_FIELDS.find((f) => f.key === r.sourceFieldKey);
                  const bad = r.isMandatory && !r.sourceFieldKey && !r.staticValue;
                  return (
                    <tr key={i} draggable={editable} onDragStart={() => setDragIdx(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragIdx !== null) move(dragIdx, i); setDragIdx(null); }}
                      className={cn('border-t border-slate-100', dragIdx === i && 'opacity-40', bad && 'bg-amber-50/60')}>
                      <td className="w-6 cursor-grab px-2 text-slate-300"><GripVertical className="h-4 w-4" /></td>
                      <td className="w-8 px-2 text-xs text-slate-400">{i + 1}</td>
                      <td className="px-2 py-1.5"><Input value={r.clientColumn} onChange={(e) => update(i, { clientColumn: e.target.value })} className="h-8 min-w-[150px]" disabled={!editable} aria-label="Client column" /></td>
                      <td className="px-2 py-1.5">
                        <Select value={r.sourceFieldKey ?? ''} onChange={(e) => update(i, { sourceFieldKey: e.target.value || null })} className="h-8 min-w-[190px]" disabled={!editable} aria-label="Source field">
                          <option value="">— Static value only —</option>
                          {CATEGORIES.map((cat) => (
                            <optgroup key={cat} label={humanize(cat)}>
                              {SYSTEM_FIELDS.filter((f) => f.category === cat).map((f) => <option key={f.key} value={f.key}>{f.label}{usedKeys.has(f.key) && f.key !== r.sourceFieldKey ? ' ·' : ''}</option>)}
                            </optgroup>
                          ))}
                        </Select>
                      </td>
                      <td className="px-2 py-1.5"><Input value={r.staticValue ?? ''} onChange={(e) => update(i, { staticValue: e.target.value || null })} className="h-8 w-32" disabled={!editable} placeholder={r.sourceFieldKey ? 'If empty' : 'Value'} aria-label="Static value" /></td>
                      <td className="px-2 py-1.5">
                        <div className="flex gap-1">
                          {field?.dataType === 'date' && <Select value={r.transform?.dateFormat ?? ''} onChange={(e) => setT(i, { dateFormat: e.target.value || undefined })} className="h-8 w-36 text-xs" disabled={!editable} aria-label="Date format"><option value="">ISO date</option>{DATE_FORMATS.map((d) => <option key={d}>{d}</option>)}</Select>}
                          {field?.dataType === 'phone' && <Select value={r.transform?.phoneFormat ?? ''} onChange={(e) => setT(i, { phoneFormat: (e.target.value || undefined) as never })} className="h-8 w-32 text-xs" disabled={!editable} aria-label="Phone format"><option value="">As captured</option><option value="e164">+E.164</option><option value="digits">Digits only</option></Select>}
                          {r.sourceFieldKey === 'country' && <Select value={r.transform?.countryFormat ?? ''} onChange={(e) => setT(i, { countryFormat: (e.target.value || undefined) as never })} className="h-8 w-32 text-xs" disabled={!editable} aria-label="Country format"><option value="">As captured</option><option value="name">Full name</option><option value="iso2">ISO-2 code</option></Select>}
                          {(!field || ['text', 'email'].includes(field.dataType)) && <Select value={r.transform?.case ?? ''} onChange={(e) => setT(i, { case: (e.target.value || undefined) as never })} className="h-8 w-32 text-xs" disabled={!editable} aria-label="Case"><option value="">As captured</option><option value="upper">UPPER</option><option value="lower">lower</option><option value="title">Title Case</option></Select>}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-center"><input type="checkbox" className="accent-brand-600" checked={r.isMandatory} disabled={!editable} onChange={(e) => update(i, { isMandatory: e.target.checked })} aria-label="Mandatory" /></td>
                      <td className="whitespace-nowrap px-1 py-1.5">
                        {editable && (<>
                          <Button size="icon" variant="ghost" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label="Move up"><ArrowUp /></Button>
                          <Button size="icon" variant="ghost" onClick={() => move(i, i + 1)} disabled={i === rows.length - 1} aria-label="Move down"><ArrowDown /></Button>
                          <Button size="icon" variant="ghost" onClick={() => { setRows(rows.filter((_, j) => j !== i)); setDirty(true); }} aria-label="Remove column"><Trash2 /></Button>
                        </>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="File settings" />
            <CardBody className="space-y-4">
              <Field label="File type"><Select value={fileFormat} onChange={(e) => { setFileFormat(e.target.value); setDirty(true); }} disabled={!editable}><option value="csv">CSV</option><option value="xlsx">Excel (XLSX)</option></Select></Field>
              <Field label="File name pattern" hint="Tokens: {client} {campaign} {date} {batch}"><Input value={pattern} onChange={(e) => { setPattern(e.target.value); setDirty(true); }} disabled={!editable} /></Field>
              {version && <Button variant="secondary" className="w-full" asChild><a href={`/api/v1/delivery-schema-versions/${version.id}/sample`}><Download />Download test file (v{version.versionNo})</a></Button>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Versions" />
            <ol className="divide-y divide-slate-100 text-xs">
              {s.versions.map((v: any) => <li key={v.id} className="px-4 py-2"><span className="font-medium">v{v.versionNo}</span> · {humanize(v.status)}{v.frozenAt ? ' · frozen' : ''}<p className="text-slate-500">{fmtDateTime(v.createdAt)} · {v.createdBy}</p></li>)}
            </ol>
          </Card>
        </div>
      </div>
      {sample && !dirty && (
        <Card className="mt-4">
          <CardHeader title="Preview" description="Column order and formatting exactly as the client will receive them (example values)." />
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50"><tr>{sample.header.map((h: string) => <th key={h} className="whitespace-nowrap px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
              <tbody>{sample.rows.map((r: string[], i: number) => <tr key={i} className="border-t border-slate-100">{r.map((v, j) => <td key={j} className="whitespace-nowrap px-3 py-1.5 text-slate-600">{v}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
