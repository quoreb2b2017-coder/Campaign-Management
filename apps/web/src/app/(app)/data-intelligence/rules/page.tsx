'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DI } from '@/components/dice';
import { PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { Notice, Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';

const WEIGHTS: Array<[string, string]> = [['email', 'Email'], ['phone', 'Phone'], ['contact', 'Contact (names, LinkedIn)'], ['company', 'Company'], ['title', 'Job title'], ['location', 'Location']];

export default function RulesPage() {
  const can = useCan();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['dice-rules'], queryFn: () => api.get(`${DI}/rules`) });
  const [versionId, setVersionId] = useState('');
  useEffect(() => { if (!versionId && data?.versions?.length) setVersionId(data.versions[0].id); }, [data, versionId]);
  const { data: version } = useQuery({ queryKey: ['dice-rule-version', versionId], queryFn: () => api.get(`${DI}/rules/versions/${versionId}`), enabled: !!versionId });
  const [draft, setDraft] = useState<any>(null);
  const [json, setJson] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { if (version) { setDraft(structuredClone(version.resolved)); setJson(JSON.stringify(version.resolved.dictionaries, null, 2)); } }, [version]);
  const manage = can('data_intelligence.rules.manage');
  const save = useMutation({
    mutationFn: () => {
      let dictionaries;
      try { dictionaries = JSON.parse(json); } catch { throw new Error('The dictionaries are not valid JSON'); }
      return api.post(`${DI}/rules/versions`, { ruleSetId: version.ruleSetId, content: { ...draft, dictionaries }, note: note || undefined });
    },
    onSuccess: (r) => { toast.success(`Saved as version ${r.versionNo}. Projects keep their version until you move them.`); setNote(''); qc.invalidateQueries({ queryKey: ['dice-rules'] }); setVersionId(r.id); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (isLoading || !data) return <Skeleton className="h-96" />;
  const setNum = (path: string[], v: string) => { const d = structuredClone(draft); let o = d; for (const k of path.slice(0, -1)) o = o[k]; o[path[path.length - 1]] = Number(v); setDraft(d); };
  const total = draft ? Object.values(draft.scoring.weights as Record<string, number>).reduce((a, b) => a + b, 0) : 0;
  return (
    <>
      <PageHeader title="Rules & configuration" description="Checks, scoring weights, grade thresholds, duplicate thresholds, required fields and dictionaries. Saving creates a new immutable version; each project records the version it used." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select value={versionId} onChange={(e) => setVersionId(e.target.value)} className="w-96">
          {data.versions.map((v: any) => <option key={v.id} value={v.id}>{data.sets.find((s: any) => s.id === v.ruleSetId)?.name} · v{v.versionNo}{v.note ? ` — ${v.note}` : ''} ({v.projects} projects)</option>)}
        </Select>
        {version && <span className="text-sm text-slate-500">Created {fmtDateTime(version.createdAt)}</span>}
      </div>
      {!manage && <Notice tone="blue" className="mb-4">You can view the rules. Changing them needs the rules-management permission.</Notice>}
      {!draft ? <Skeleton className="h-64" /> : (
        <Tabs defaultValue="scoring">
          <TabsList><TabsTrigger value="scoring">Scoring</TabsTrigger><TabsTrigger value="dedupe">Duplicates</TabsTrigger><TabsTrigger value="checks">Checks & required fields</TabsTrigger><TabsTrigger value="enrichment">Enrichment</TabsTrigger><TabsTrigger value="dictionaries">Dictionaries</TabsTrigger></TabsList>
          <TabsContent value="scoring" className="pt-3">
            <Card><CardHeader title="Quality score weights" description={`Points per category. Current total ${total}${total !== 100 ? ' — scores are scaled to 100' : ''}.`} />
              <CardBody className="grid gap-4 sm:grid-cols-3">
                {WEIGHTS.map(([k, label]) => <Field key={k} label={label}><Input type="number" min={0} max={100} disabled={!manage} value={draft.scoring.weights[k]} onChange={(e) => setNum(['scoring', 'weights', k], e.target.value)} /></Field>)}
                <Field label="Excellent from"><Input type="number" disabled={!manage} value={draft.scoring.grades.excellent} onChange={(e) => setNum(['scoring', 'grades', 'excellent'], e.target.value)} /></Field>
                <Field label="Good from"><Input type="number" disabled={!manage} value={draft.scoring.grades.good} onChange={(e) => setNum(['scoring', 'grades', 'good'], e.target.value)} /></Field>
                <Field label="Needs improvement from"><Input type="number" disabled={!manage} value={draft.scoring.grades.needsImprovement} onChange={(e) => setNum(['scoring', 'grades', 'needsImprovement'], e.target.value)} /></Field>
                <Field label="Minimum score to be campaign-ready"><Input type="number" disabled={!manage} value={draft.scoring.campaignReadyMin} onChange={(e) => setNum(['scoring', 'campaignReadyMin'], e.target.value)} /></Field>
              </CardBody>
            </Card>
          </TabsContent>
          <TabsContent value="dedupe" className="pt-3">
            <Card><CardHeader title="Duplicate thresholds" description="Matches below the review threshold are treated as different records. Nothing is merged automatically." />
              <CardBody className="grid gap-4 sm:grid-cols-2">
                <Field label="Strong match from" hint="0.5–1"><Input type="number" step="0.01" disabled={!manage} value={draft.dedupe.strongMin} onChange={(e) => setNum(['dedupe', 'strongMin'], e.target.value)} /></Field>
                <Field label="Needs review from" hint="0.5–1"><Input type="number" step="0.01" disabled={!manage} value={draft.dedupe.reviewMin} onChange={(e) => setNum(['dedupe', 'reviewMin'], e.target.value)} /></Field>
                <Switch disabled={!manage} checked={draft.dedupe.autoClassifyExact} onChange={(v) => setDraft({ ...draft, dedupe: { ...draft.dedupe, autoClassifyExact: v } })} label="Classify exact email/LinkedIn matches automatically (never merged)" />
                <Switch disabled={!manage} checked={draft.dedupe.includeExistingContacts} onChange={(v) => setDraft({ ...draft, dedupe: { ...draft.dedupe, includeExistingContacts: v } })} label="Also match against existing Leadsmatics contacts" />
              </CardBody>
            </Card>
          </TabsContent>
          <TabsContent value="checks" className="pt-3">
            <Card><CardHeader title="Required fields" description="A record missing any of these is not campaign-ready." />
              <CardBody>
                <Input disabled={!manage} value={(draft.requiredFields ?? []).join(', ')} onChange={(e) => setDraft({ ...draft, requiredFields: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                <div className="mt-4 flex flex-wrap gap-2">{Object.entries(draft.checks ?? {}).map(([k, v]) => <Badge key={k} tone={v ? 'green' : 'gray'}>{k}: {String(v)}</Badge>)}</div>
              </CardBody>
            </Card>
          </TabsContent>
          <TabsContent value="enrichment" className="pt-3">
            <Card><CardHeader title="Enrichment approvals" />
              <CardBody className="grid gap-4 sm:grid-cols-2">
                <Switch disabled={!manage} checked={draft.enrichment.requireApproval} onChange={(v) => setDraft({ ...draft, enrichment: { ...draft.enrichment, requireApproval: v } })} label="Every enriched value needs a person's approval" />
                <Field label="Auto-approve empty fields from confidence" hint="Only when approval is not required; AI values always need approval"><Input type="number" step="0.01" disabled={!manage} value={draft.enrichment.autoApproveMinConfidence} onChange={(e) => setNum(['enrichment', 'autoApproveMinConfidence'], e.target.value)} /></Field>
              </CardBody>
            </Card>
          </TabsContent>
          <TabsContent value="dictionaries" className="pt-3">
            <Card><CardHeader title="Title and industry dictionaries" description="Job-title aliases, seniority/department/function patterns (regular expressions), industry aliases." />
              <CardBody><Textarea rows={22} disabled={!manage} className="font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} /></CardBody>
            </Card>
          </TabsContent>
        </Tabs>
      )}
      {manage && draft && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Field label="What changed" className="min-w-[320px] flex-1"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. raise campaign-ready minimum to 60" /></Field>
          <Button onClick={() => save.mutate()} loading={save.isPending}><Save />Save as new version</Button>
        </div>
      )}
    </>
  );
}
