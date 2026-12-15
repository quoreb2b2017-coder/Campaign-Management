'use client';

import { COMPONENT_REQUIREMENTS, LEAD_STAGE_LABELS } from '@leadsmatics/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { EmptyState, Notice, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { humanize } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';

const FRAMEWORK_LABELS: Record<string, string> = { mql: 'MQL', sql: 'SQL', sal: 'SAL', bant: 'BANT', appointment: 'Appointment', content: 'Content', abm: 'ABM', custom: 'Custom' };
const REQ_TONE: Record<string, 'brand' | 'gray' | 'amber'> = { mandatory: 'brand', optional: 'gray', conditional: 'amber' };
const toKey = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'c_$1').slice(0, 40);

/** Administration of the campaign-type and qualification-model catalogues. Used entries are deactivated, never deleted. */
export default function CataloguePage() {
  const can = useCan();
  const manage = can('campaigns.catalogue.manage');
  const qc = useQueryClient();
  const { get, set } = useUrlState();
  const tab = get('tab', 'types');
  const [showInactive, setShowInactive] = useState(true);
  const { data: meta } = useQuery({ queryKey: ['catalogue-meta'], queryFn: () => api.get('/campaign-catalogue/meta') });
  const { data: types } = useQuery({ queryKey: ['catalogue-types', 'all'], queryFn: () => api.get('/campaign-catalogue/types?includeInactive=true') });
  const { data: models } = useQuery({ queryKey: ['catalogue-models', 'all'], queryFn: () => api.get('/campaign-catalogue/qualification-models?includeInactive=true') });
  const [type, setType] = useState<any>(null);
  const [model, setModel] = useState<any>(null);
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['catalogue-types'] }); qc.invalidateQueries({ queryKey: ['catalogue-models'] }); };

  const saveType = useMutation({
    mutationFn: () => {
      const body = { code: type.code, label: type.label, description: type.description || null, defaultQualificationModelId: type.defaultQualificationModelId || null, workflow: type.workflow, fieldRequirements: type.fieldRequirements, active: type.active, ...(type.id ? {} : { position: (types?.length ?? 0) * 10 + 10 }) };
      return type.id ? api.patch(`/campaign-catalogue/types/${type.id}`, body) : api.post('/campaign-catalogue/types', body);
    },
    onSuccess: () => { toast.success('Campaign type saved'); setType(null); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveModel = useMutation({
    mutationFn: () => {
      const body = { code: model.code, label: model.label, description: model.description || null, framework: model.framework, active: model.active, components: model.components.map((c: any) => ({ key: c.key, label: c.label, requirement: c.requirement, condition: c.requirement === 'conditional' ? c.condition || null : null, guidance: c.guidance || null })), ...(model.id ? {} : { position: (models?.length ?? 0) * 10 + 10 }) };
      return model.id ? api.patch(`/campaign-catalogue/qualification-models/${model.id}`, body) : api.post('/campaign-catalogue/qualification-models', body);
    },
    onSuccess: () => { toast.success('Qualification model saved'); setModel(null); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: ({ kind, row }: { kind: 'types' | 'qualification-models'; row: any }) => api.patch(`/campaign-catalogue/${kind}/${row.id}`, { active: !row.active }),
    onSuccess: (_r, v) => { toast.success(`${v.row.label} ${v.row.active ? 'deactivated — existing campaigns keep it' : 'activated'}`); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const move = useMutation({
    mutationFn: ({ kind, list, index, dir }: { kind: 'types' | 'qualification-models'; list: any[]; index: number; dir: -1 | 1 }) => {
      const ids = list.map((r) => r.id);
      [ids[index], ids[index + dir]] = [ids[index + dir], ids[index]];
      return api.post(`/campaign-catalogue/${kind}/reorder`, { ids });
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(errorMessage(e)),
  });

  const typeRows = (types ?? []).filter((t: any) => showInactive || t.active);
  const modelRows = (models ?? []).filter((m: any) => showInactive || m.active);
  const OrderCell = ({ kind, list, i }: { kind: 'types' | 'qualification-models'; list: any[]; i: number }) => (
    <td className="w-16 px-2 py-2">
      {manage && showInactive && (
        <div className="flex gap-0.5">
          <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0 || move.isPending} onClick={() => move.mutate({ kind, list, index: i, dir: -1 })}><ArrowUp /></Button>
          <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === list.length - 1 || move.isPending} onClick={() => move.mutate({ kind, list, index: i, dir: 1 })}><ArrowDown /></Button>
        </div>
      )}
    </td>
  );

  return (
    <>
      <PageHeader
        title="Campaign catalogue"
        description="Campaign types say what is delivered; qualification models say how a lead qualifies. Both are chosen separately on every campaign. Types and models in use cannot be deleted — deactivate them to hide them from new campaigns."
        actions={manage && (tab === 'types'
          ? <Button onClick={() => setType({ code: '', label: '', description: '', defaultQualificationModelId: '', workflow: [], fieldRequirements: {}, active: true, campaignCount: 0 })}><Plus />New campaign type</Button>
          : <Button onClick={() => setModel({ code: '', label: '', description: '', framework: 'custom', active: true, components: [], campaignCount: 0 })}><Plus />New qualification model</Button>)}
      />
      {!manage && <Notice tone="blue" className="mb-4">You can view the catalogue. Changes need the “Manage campaign catalogue” permission.</Notice>}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'types' ? null : v })}>
          <TabsList>
            <TabsTrigger value="types" count={types?.filter((t: any) => t.active).length}>Campaign types</TabsTrigger>
            <TabsTrigger value="models" count={models?.filter((m: any) => m.active).length}>Qualification models</TabsTrigger>
          </TabsList>
        </Tabs>
        <Switch checked={showInactive} onChange={setShowInactive} label="Show inactive" />
      </div>

      {tab === 'types' && (
        <Card>
          {!types ? <Skeleton className="h-64" /> : !typeRows.length ? <EmptyState title="No campaign types" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['', 'Campaign type', 'Default qualification', 'Workflow', 'Required fields', 'Campaigns', 'Status', ''].map((h, i) => <th key={i} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                <tbody>{typeRows.map((t: any, i: number) => (
                  <tr key={t.id} className="border-t border-slate-100 align-top">
                    <OrderCell kind="types" list={typeRows} i={i} />
                    <td className="px-3 py-2"><p className="font-medium text-slate-900">{t.label}</p><p className="font-mono text-2xs text-slate-500">{t.code}</p>{t.description && <p className="mt-0.5 max-w-sm text-xs text-slate-500">{t.description}</p>}</td>
                    <td className="px-3 py-2">{t.defaultQualificationModel ?? <span className="text-slate-400">None</span>}</td>
                    <td className="px-3 py-2 text-xs">{t.workflow?.length ? t.workflow.map((s: string) => LEAD_STAGE_LABELS[s as keyof typeof LEAD_STAGE_LABELS] ?? humanize(s)).join(' → ') : <span className="text-slate-400">Standard</span>}</td>
                    <td className="px-3 py-2"><div className="flex flex-wrap gap-1">{Object.entries(t.fieldRequirements ?? {}).filter(([, v]) => v === 'required').map(([k]) => <Badge key={k}>{meta?.fieldRequirements.find((f: any) => f.key === k)?.label ?? k}</Badge>)}</div></td>
                    <td className="px-3 py-2 tabular-nums">{t.campaignCount}</td>
                    <td className="px-3 py-2">{t.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}{t.isSystem && <span className="ml-1 text-2xs text-slate-400">default</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{manage && <>
                      <Button size="sm" variant="ghost" onClick={() => setType({ ...t, description: t.description ?? '', defaultQualificationModelId: t.defaultQualificationModelId ?? '', workflow: t.workflow ?? [], fieldRequirements: t.fieldRequirements ?? {} })}>Edit</Button>
                      <Button size="sm" variant="ghost" loading={toggle.isPending && toggle.variables?.row.id === t.id} onClick={() => toggle.mutate({ kind: 'types', row: t })}>{t.active ? 'Deactivate' : 'Activate'}</Button>
                    </>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'models' && (
        <Card>
          {!models ? <Skeleton className="h-64" /> : !modelRows.length ? <EmptyState title="No qualification models" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr>{['', 'Qualification model', 'Framework', 'Components', 'Used by', 'Status', ''].map((h, i) => <th key={i} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
                <tbody>{modelRows.map((m: any, i: number) => (
                  <tr key={m.id} className="border-t border-slate-100 align-top">
                    <OrderCell kind="qualification-models" list={modelRows} i={i} />
                    <td className="px-3 py-2"><p className="font-medium text-slate-900">{m.label}</p><p className="font-mono text-2xs text-slate-500">{m.code}</p>{m.description && <p className="mt-0.5 max-w-sm text-xs text-slate-500">{m.description}</p>}</td>
                    <td className="px-3 py-2">{FRAMEWORK_LABELS[m.framework] ?? m.framework}</td>
                    <td className="px-3 py-2"><div className="flex max-w-md flex-wrap gap-1">{m.components.map((c: any) => <Badge key={c.key} tone={REQ_TONE[c.requirement]}><span title={c.condition ?? undefined}>{c.label} · {c.requirement}</span></Badge>)}</div></td>
                    <td className="px-3 py-2 text-xs">{m.campaignCount} campaigns<br />{m.typeCount} types (default)</td>
                    <td className="px-3 py-2">{m.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}{m.isSystem && <span className="ml-1 text-2xs text-slate-400">default</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{manage && <>
                      <Button size="sm" variant="ghost" onClick={() => setModel({ ...m, description: m.description ?? '', components: m.components.map((c: any) => ({ ...c, condition: c.condition ?? '', guidance: c.guidance ?? '' })) })}>Edit</Button>
                      <Button size="sm" variant="ghost" loading={toggle.isPending && toggle.variables?.row.id === m.id} onClick={() => toggle.mutate({ kind: 'qualification-models', row: m })}>{m.active ? 'Deactivate' : 'Activate'}</Button>
                    </>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Dialog open={!!type} onOpenChange={(v) => !v && setType(null)}>
        <DialogContent title={type?.id ? `Edit ${type.label}` : 'New campaign type'} className="max-w-2xl" footer={<><Button variant="secondary" onClick={() => setType(null)}>Cancel</Button><Button onClick={() => saveType.mutate()} loading={saveType.isPending} disabled={!type?.label || !type?.code}>Save</Button></>}>
          {type && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Label" required><Input value={type.label} onChange={(e) => setType({ ...type, label: e.target.value, ...(!type.id && (!type.code || type.code === toKey(type.label)) ? { code: toKey(e.target.value) } : {}) })} placeholder="e.g. PQL" /></Field>
                <Field label="Code" required hint={type.campaignCount ? 'Used by campaigns — the code is fixed' : 'Stable key used in reports and integrations'}><Input value={type.code} disabled={type.campaignCount > 0} onChange={(e) => setType({ ...type, code: e.target.value })} className="font-mono" /></Field>
                <Field label="Description" className="sm:col-span-2"><Textarea rows={2} value={type.description} onChange={(e) => setType({ ...type, description: e.target.value })} /></Field>
                <Field label="Default qualification model" hint="Pre-selected in the wizard; each campaign can choose another">
                  <Select value={type.defaultQualificationModelId} onChange={(e) => setType({ ...type, defaultQualificationModelId: e.target.value })}>
                    <option value="">None</option>
                    {models?.filter((m: any) => m.active || m.id === type.defaultQualificationModelId).map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </Select>
                </Field>
                <Field label="Status"><Switch checked={type.active} onChange={(v) => setType({ ...type, active: v })} label={type.active ? 'Active — offered for new campaigns' : 'Inactive — hidden from new campaigns'} /></Field>
              </div>
              <div className="border-t border-slate-100 pt-4">
                <p className="mb-1 text-sm font-medium text-slate-800">Applicable workflow stages</p>
                <p className="mb-3 text-xs text-slate-500">Leave all unticked for the standard workflow. Sourcing, QA and delivery always apply.</p>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {meta?.stages.map((s: string) => (
                    <Checkbox key={s} label={LEAD_STAGE_LABELS[s as keyof typeof LEAD_STAGE_LABELS] ?? humanize(s)} checked={type.workflow.includes(s)} onChange={(e) => setType({ ...type, workflow: e.target.checked ? meta.stages.filter((x: string) => x === s || type.workflow.includes(x)) : type.workflow.filter((x: string) => x !== s) })} />
                  ))}
                </div>
              </div>
              <div className="border-t border-slate-100 pt-4">
                <p className="mb-3 text-sm font-medium text-slate-800">Field requirements</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {meta?.fieldRequirements.map((f: any) => (
                    <Field key={f.key} label={f.label}>
                      <Select value={type.fieldRequirements[f.key] ?? 'optional'} onChange={(e) => setType({ ...type, fieldRequirements: { ...type.fieldRequirements, [f.key]: e.target.value } })}>
                        <option value="optional">Optional</option><option value="required">Required</option>
                      </Select>
                    </Field>
                  ))}
                </div>
              </div>
              {type.id && <Notice tone="blue">Label, description and requirement changes apply to new campaigns and to the wizard immediately. Existing campaigns keep their type and history.</Notice>}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!model} onOpenChange={(v) => !v && setModel(null)}>
        <DialogContent title={model?.id ? `Edit ${model.label}` : 'New qualification model'} className="max-w-3xl" footer={<><Button variant="secondary" onClick={() => setModel(null)}>Cancel</Button><Button onClick={() => saveModel.mutate()} loading={saveModel.isPending} disabled={!model?.label || !model?.code}>Save</Button></>}>
          {model && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Label" required><Input value={model.label} onChange={(e) => setModel({ ...model, label: e.target.value, ...(!model.id && (!model.code || model.code === toKey(model.label)) ? { code: toKey(e.target.value) } : {}) })} placeholder="e.g. Custom Enterprise Qualification" /></Field>
                <Field label="Code" required hint={model.campaignCount ? 'Used by campaigns — the code is fixed' : undefined}><Input value={model.code} disabled={model.campaignCount > 0} onChange={(e) => setModel({ ...model, code: e.target.value })} className="font-mono" /></Field>
                <Field label="Framework" hint="Groups models in reports"><Select value={model.framework} onChange={(e) => setModel({ ...model, framework: e.target.value })}>{Object.entries(FRAMEWORK_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
                <Field label="Status"><Switch checked={model.active} onChange={(v) => setModel({ ...model, active: v })} label={model.active ? 'Active' : 'Inactive'} /></Field>
                <Field label="Description" className="sm:col-span-2"><Textarea rows={2} value={model.description} onChange={(e) => setModel({ ...model, description: e.target.value })} /></Field>
              </div>
              <div className="border-t border-slate-100 pt-4">
                <div className="mb-3 flex items-center justify-between">
                  <div><p className="text-sm font-medium text-slate-800">Qualification components</p><p className="text-xs text-slate-500">Each component is mandatory, optional, or conditional (with the condition stated). Campaigns copy these into their specification and can tune them per campaign.</p></div>
                  <Button size="sm" variant="secondary" onClick={() => setModel({ ...model, components: [...model.components, { key: '', label: '', requirement: 'mandatory', condition: '', guidance: '' }] })}><Plus />Add</Button>
                </div>
                {!model.components.length && <p className="text-sm text-slate-500">No components yet.</p>}
                <div className="space-y-3">
                  {model.components.map((c: any, i: number) => {
                    const upd = (patch: any) => setModel({ ...model, components: model.components.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)) });
                    return (
                      <div key={i} className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-[1fr_140px_150px_auto]">
                        <Input value={c.label} placeholder="Component, e.g. Budget" aria-label="Component label" onChange={(e) => upd({ label: e.target.value, ...(!c.key || c.key === toKey(c.label) ? { key: toKey(e.target.value) } : {}) })} />
                        <Input value={c.key} placeholder="key" aria-label="Component key" className="font-mono text-xs" onChange={(e) => upd({ key: e.target.value })} />
                        <Select value={c.requirement} aria-label="Requirement" onChange={(e) => upd({ requirement: e.target.value })}>{COMPONENT_REQUIREMENTS.map((r) => <option key={r} value={r}>{humanize(r)}</option>)}</Select>
                        <Button size="icon" variant="ghost" aria-label="Remove component" onClick={() => setModel({ ...model, components: model.components.filter((_: any, j: number) => j !== i) })}><Trash2 /></Button>
                        {c.requirement === 'conditional' && <Input className="sm:col-span-4" value={c.condition} placeholder="Condition, e.g. Only when the deal exceeds $50k" aria-label="Condition" onChange={(e) => upd({ condition: e.target.value })} />}
                        <Input className="sm:col-span-4" value={c.guidance} placeholder="Guidance for agents and QA (optional)" aria-label="Guidance" onChange={(e) => upd({ guidance: e.target.value })} />
                      </div>
                    );
                  })}
                </div>
              </div>
              {model.id && <Notice tone="blue">Changes apply to campaigns created or switched to this model afterwards. Existing campaigns keep the components recorded in their specification versions.</Notice>}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
