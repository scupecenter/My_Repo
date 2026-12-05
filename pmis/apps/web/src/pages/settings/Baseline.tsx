import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, QueryFallback } from '@/components/States';
import { useApproveBaselineVersion, useBaselineVersion, useBaselineVersions, useCreateBaselineVersion, useSaveBaselineEntry } from '@/api/settings';
import type { BaselineEntry } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { DateInput } from '@/components/DateInput';

/** F-3 (migrations 8024, 8061): Settings > Workflow > Baseline. Versions are drafts seeded from the plan in force; entries are edited while the
 * version is a draft (a milestone baseline follows the baseline of the previous milestone) and approving supersedes the version in force. */
export function Baseline() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useBaselineVersions();
  const create = useCreateBaselineVersion();
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const errs = fieldErrors(create.error);
  return (
    <div className="space-y-4" data-testid="page-baseline">
      <section className="card overflow-x-auto p-4" tabIndex={0} aria-label={t('baseline.versions')}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">{t('baseline.versions')}</h2>
          <button className="btn btn-accent" data-testid="baseline-new" disabled={!label.trim() || open} onClick={() => setOpen(true)}>{t('baseline.new')}</button>
        </div>
        <label className="block max-w-md text-sm font-semibold">{t('baseline.label')}
          <input className="input mt-1 font-normal" data-testid="baseline-label" value={label} onChange={(e) => setLabel(e.target.value)} />
          <FieldErr errs={errs} path="/label" /></label>
        <table className="mt-3 w-full text-sm"><thead className="text-mute"><tr><th className="p-2 text-start">{t('baseline.col_version')}</th><th className="p-2 text-start">{t('baseline.label')}</th><th className="p-2 text-start">{t('baseline.col_status')}</th><th className="p-2 text-start">{t('baseline.col_entries')}</th><th className="p-2 text-start">{t('baseline.col_sites')}</th><th className="p-2 text-start">{t('baseline.col_approved')}</th></tr></thead>
          <tbody data-testid="baseline-versions">{(q.data?.versions ?? []).map((v) => (
            <tr key={v.id} className="cursor-pointer border-t border-line" data-testid={`baseline-version-${v.version}`} onClick={() => setSel(v.id!)}>
              <td className="p-2">v{v.version}{v.status === 'approved' && <span className="chip ms-2 bg-doneBg text-doneInk">{t('baseline.current')}</span>}</td>
              <td className="p-2">{v.label}</td><td className="p-2">{t(`baseline.status_${v.status}`)}</td><td className="p-2">{v.entries}</td><td className="p-2">{v.sites}</td>
              <td className="p-2 text-mute">{v.approved_at?.slice(0, 10) ?? '—'}</td></tr>))}</tbody></table>
        {!q.data && <QueryFallback queries={[q]} testid="baseline-loading" />}
        {q.data && !q.data.versions.length && <EmptyState testid="baseline-empty" title={t('baseline.empty')} hint={t('baseline.empty_hint')} />}
      </section>
      {sel && <BaselineEntries id={sel} onClose={() => setSel(null)} />}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="baseline-create-dialog" title={t('baseline.new')} busy={create.isPending} error={create.isError && !Object.keys(errs).length ? errText(create.error, t) : null}
          onSubmit={(reason) => create.mutate({ label: label.trim(), reason }, { onSuccess: (v) => { toast(t('settings.audited')); setOpen(false); setLabel(''); setSel(v.id ?? null); } })} />
      )}
    </div>
  );
}

function BaselineEntries({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useBaselineVersion(id);
  const save = useSaveBaselineEntry();
  const approve = useApproveBaselineVersion();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<BaselineEntry | null>(null);
  const [approving, setApproving] = useState(false);
  const v = q.data;
  const draftMode = v?.status === 'draft';
  const errs = fieldErrors(save.error);
  const rows = useMemo(() => v?.entries ?? [], [v]);
  const key = (e: BaselineEntry) => `${e.site_id}|${e.milestone_code}`;
  const valueOf = (e: BaselineEntry) => draft[key(e)] ?? e.baseline_date ?? '';
  return (
    <section className="card overflow-x-auto p-4" tabIndex={0} aria-label={t('baseline.entries')} data-testid="baseline-entries">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{t('baseline.entries_title', { version: v?.version ?? '' })}</h2>
        <div className="flex gap-2">
          {draftMode && <button className="btn btn-accent" data-testid="baseline-approve" onClick={() => setApproving(true)}>{t('baseline.approve')}</button>}
          <button className="btn" data-testid="baseline-close" onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
      {!v && <QueryFallback queries={[q]} testid="baseline-entries-loading" />}
      {v && !rows.length && <EmptyState testid="baseline-entries-empty" title={t('baseline.entries_empty')} hint={t('baseline.entries_empty_hint')} />}
      {v && !!rows.length && (
        <table className="w-full text-sm"><thead className="text-mute"><tr><th className="p-2 text-start">{t('baseline.col_site')}</th><th className="p-2 text-start">{t('baseline.col_milestone')}</th><th className="p-2 text-start">{t('baseline.col_date')}</th>{draftMode && <th className="p-2 text-start" />}</tr></thead>
          <tbody data-testid="baseline-rows">{rows.map((e) => (
            <tr key={key(e)} className="border-t border-line" data-testid={`baseline-row-${e.site_code}-${e.milestone_code}`}>
              <td className="p-2">{e.site_code}</td><td className="p-2">{e.milestone_code}</td>
              <td className="p-2">{draftMode
                ? <><DateInput className="input" data-testid={`baseline-date-${e.site_code}-${e.milestone_code}`} value={valueOf(e)} onChange={(ev) => setDraft({ ...draft, [key(e)]: ev.target.value })} /><FieldErr errs={editing && key(editing) === key(e) ? errs : {}} path="/baseline_date" /></>
                : <span className="mono text-xs">{e.baseline_date ?? '—'}</span>}</td>
              {draftMode && <td className="p-2"><button className="btn" data-testid={`baseline-save-${e.site_code}-${e.milestone_code}`} onClick={() => setEditing(e)}>{t('common.save')}</button></td>}
            </tr>))}</tbody></table>
      )}
      {editing && (
        <FormDialog open onClose={() => setEditing(null)} testid="baseline-entry-dialog" title={t('baseline.save_entry')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ id, body: { site_id: editing.site_id!, milestone_code: editing.milestone_code!, baseline_date: valueOf(editing) || null, reason } }, { onSuccess: () => { toast(t('settings.audited')); setEditing(null); } })} />
      )}
      {approving && (
        <FormDialog open onClose={() => setApproving(false)} testid="baseline-approve-dialog" title={t('baseline.approve')} description={t('baseline.approve_note')} busy={approve.isPending} error={approve.isError ? errText(approve.error, t) : null}
          onSubmit={(reason) => approve.mutate({ id, body: { reason } }, { onSuccess: () => { toast(t('settings.audited')); setApproving(false); } })} />
      )}
    </section>
  );
}
