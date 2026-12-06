import { useQueries, useQueryClient } from '@tanstack/react-query';
import { Copy, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useSites } from '@/api/sites';
import type { SiteListItem, TaskDetail } from '@/api/types';
import type { SiteTasks } from '@/api/types';
import { COPY_FIELDS, planCopy, sourceHas, type CopyField, type CopyPlan } from '@/lib/taskCopy';
import { taskErrorMessage } from '@/lib/taskErrors';
import { Combobox } from './Combobox';
import { FormDialog } from './FormDialog';

type Target = { id: string; code: string };
type Result = { ok: boolean; text?: string };

/**
 * "Copy to another site" (task view): carries the dates and the entry values of this task to the task with the same code on other sites.
 * Web only: it reads the target through GET /sites/:id/tasks and GET /tasks/:id, shows a dry run of what would be written and what it would
 * replace, and writes with the normal PATCH /tasks/:id (rights, locks and audit are the server's; the status of the target is untouched).
 */
/** Migration 1148 (repeatable tasks): a task is identified by its type code and its instance number (1 unless the type is repeatable). */
const instOf = (x: { instance_no?: number }) => x.instance_no ?? 1;

export function TaskCopyToSite({ task, open, onClose }: { task: TaskDetail; open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const inst = instOf(task);
  const [search, setSearch] = useState('');
  const [targets, setTargets] = useState<Target[]>([]);
  const [fields, setFields] = useState<Set<CopyField>>(() => new Set(COPY_FIELDS.filter((f) => sourceHas(task, f))));
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, Result> | null>(null);

  const sites = useSites({ q: search, region_id: '', scenario: '', overall_status: '', stage_code: '' }, open);
  const list: SiteListItem[] = useMemo(() => (sites.data?.pages ?? []).flatMap((p) => p.items), [sites.data]);
  const siteName = (s: SiteListItem) => (i18n.language === 'ar' && s.name_ar) || s.name;
  const options = list.filter((s) => s.id !== task.site_id && !targets.some((x) => x.id === s.id)).map((s) => ({ id: s.id, label: `${s.site_code} · ${siteName(s)}`, search: s.site_code }));

  // the same task (same code) on each chosen site, read fresh so the dry run shows what is there now
  const reads = useQueries({
    queries: targets.map((x) => ({
      queryKey: ['task-copy-target', x.id, task.task_code, inst], staleTime: 0, gcTime: 0, enabled: open && results === null, retry: false,
      queryFn: async (): Promise<TaskDetail | null> => {
        const g = await api.get<SiteTasks>(`/sites/${x.id}/tasks`);
        const hit = g.stages.flatMap((s) => s.tasks).find((k) => k.task_code === task.task_code && instOf(k as { instance_no?: number }) === inst);
        return hit ? api.get<TaskDetail>(`/tasks/${hit.id}`) : null;
      },
    })),
  });
  const plans = targets.map((x, i): CopyPlan => {
    const r = reads[i];
    return planCopy(task, r?.isSuccess ? r.data : r?.isError ? null : undefined, fields, overwrite);
  });
  const toggle = (f: CopyField) => setFields((s) => { const n = new Set(s); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  const writable = targets.filter((_, i) => plans[i]?.status === 'ready');
  const blocked = plans.filter((p) => p.status === 'needs_overwrite').length;
  const reset = () => { setTargets([]); setResults(null); setOverwrite(false); setSearch(''); };
  const close = () => { reset(); onClose(); };

  const run = async () => {
    setBusy(true);
    const out: Record<string, Result> = {};
    for (const [i, x] of targets.entries()) {
      const p = plans[i], d = reads[i]?.data;
      if (!p || p.status !== 'ready' || !d) { out[x.id] = { ok: false, text: missingText(p?.status ?? 'missing') }; continue; }
      try { await api.patch(`/tasks/${d.id}`, { version: d.version, body: p.patch }); out[x.id] = { ok: true }; }
      catch (e) { out[x.id] = { ok: false, text: taskErrorMessage(t, e) || t('errors.generic') }; }
    }
    setResults(out);
    setBusy(false);
    for (const k of ['site-tasks', 'site', 'task', 'sites', 'task-history']) void qc.invalidateQueries({ queryKey: [k] });
  };

  const label = (f: CopyField) => t(f === 'values' ? 'taskCopy.f_values' : f === 'planned_date' ? 'grid.plan' : f === 'actual_start' ? 'drawer.actual_start' : 'grid.actual');
  const done = results !== null;
  // an instance above 1 is not created here (adding one needs the workflow editor right and a step-up): the target site must already have that number
  const missingText = (st: string) => t(st === 'missing' && inst > 1 ? 'taskCopy.s_missing_instance' : `taskCopy.s_${st}`, { n: inst });
  return (
    <FormDialog open={open} onClose={close} wide title={t('taskCopy.title', { site: task.site_code, code: inst > 1 ? `${task.task_code} #${inst}` : task.task_code })} testid="task-copy" withReason={false}
      busy={busy} disabled={done || !writable.length || !fields.size} submitLabel={t('taskCopy.go', { n: writable.length })} onSubmit={() => void run()}>
      <p className="text-sm text-mute">{t('taskCopy.hint')}</p>
      <section aria-label={t('taskCopy.fields')} className="space-y-1 text-sm" data-testid="task-copy-fields">
        <div className="font-semibold">{t('taskCopy.fields')}</div>
        {COPY_FIELDS.map((f) => {
          const n = f === 'values' ? Object.values((task.values ?? {}) as Record<string, unknown>).filter((v) => v !== null && v !== undefined && v !== '').length : 0;
          const has = sourceHas(task, f);
          return (
            <label key={f} className="flex items-center gap-2">
              <input type="checkbox" data-testid={`task-copy-field-${f}`} disabled={!has || done} checked={fields.has(f) && has} onChange={() => toggle(f)} />
              <span>{label(f)}{f === 'values' && has ? ` (${t('taskCopy.n_values', { count: n })})` : ''}</span>
              {!has && <span className="text-xs text-mute">{t('taskCopy.nothing')}</span>}
            </label>
          );
        })}
      </section>

      {!done && (
        <section className="space-y-2" aria-label={t('taskCopy.sites')}>
          <div className="font-semibold text-sm">{t('taskCopy.sites')}</div>
          <input className="input w-full" data-testid="task-copy-search" aria-label={t('taskCopy.search')} placeholder={t('taskCopy.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <Combobox testid="task-copy-site" label={t('taskCopy.pick')} placeholder={t('taskCopy.pick')} value="" options={options} emptyText={t('taskCopy.no_sites')}
            onChange={(id) => { const s = list.find((x) => x.id === id); if (s) setTargets((a) => [...a, { id: s.id, code: s.site_code }]); }} />
        </section>
      )}

      {targets.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="task-copy-targets" aria-label={t('taskCopy.dry_run')}>
          {targets.map((x, i) => {
            const p = plans[i]!, r = results?.[x.id];
            const detail = p.status === 'ready' || p.status === 'needs_overwrite'
              ? t('taskCopy.line_writes', { fields: p.writes.map(label).join(', ') }) + (p.overwrites.length ? ` · ${t('taskCopy.line_overwrites', { fields: p.overwrites.map(label).join(', ') })}` : '')
              : missingText(p.status);
            return (
              <li key={x.id} data-testid={`task-copy-row-${x.code}`} data-status={r ? (r.ok ? 'done' : 'failed') : p.status} className="flex items-start gap-2 rounded-md border border-line p-2">
                <span className="mono font-bold">{x.code}</span>
                <span className="flex-1" data-testid={`task-copy-line-${x.code}`}>{r ? (r.ok ? t('taskCopy.done') : r.text) : detail}</span>
                {!done && <button type="button" className="btn px-1" aria-label={t('taskCopy.remove', { site: x.code })} onClick={() => setTargets((a) => a.filter((k) => k.id !== x.id))}><X size={14} /></button>}
              </li>
            );
          })}
        </ul>
      )}

      {!done && blocked > 0 && (
        <label className="flex items-start gap-2 rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="task-copy-overwrite-box">
          <input type="checkbox" data-testid="task-copy-overwrite" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
          <span>{t('taskCopy.overwrite', { count: blocked })}</span>
        </label>
      )}
      <p className="flex items-center gap-1 text-xs text-mute"><Copy size={12} />{t('taskCopy.note')}</p>
    </FormDialog>
  );
}
