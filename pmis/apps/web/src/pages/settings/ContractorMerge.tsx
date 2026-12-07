import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useContractorMerge, useContractorMergeAccess, useContractorMergeLog, useContractorMergePreview, useSetContractorMergeAccess } from '@/api/contractorMerge';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Imports > Merge duplicate contractors (migration 8460, contract 0.15.3151). Name the contractor that stays and the duplicate; the preview shows the tables and rows
 * that would move, the aliases that follow and what makes the merge refuse. The merge repoints the references, hides the duplicate and audits the counts. Nothing is deleted.
 * Door (8462): the System Admin, or a holder of templates edit while the setting imports.merge_contractors (off by default) allows it; anyone else gets a 403 and the page shows the error.
 */
export function ContractorMerge() {
  const { t } = useTranslation();
  const toast = useToast();
  const [names, setNames] = useState({ keep: '', duplicate: '' });
  const [asked, setAsked] = useState<{ keep: string; duplicate: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const preview = useContractorMergePreview(asked?.keep ?? '', asked?.duplicate ?? '');
  const merge = useContractorMerge();
  const log = useContractorMergeLog(true);
  const p = preview.data;
  const access = useContractorMergeAccess();
  const setAccess = useSetContractorMergeAccess();
  const [accessOpen, setAccessOpen] = useState(false);
  return (
    <section className="card space-y-3 p-4" data-testid="page-contractor-merge">
      <h2 className="font-bold">{t('contractorMerge.title')}</h2>
      <p className="text-sm text-mute">{t('contractorMerge.note')}</p>
      {access.data?.can_edit && (
        <div className="space-y-1 border-b pb-3" data-testid="cm-access">
          <h3 className="text-sm font-semibold">{t('contractorMerge.access_title')}</h3>
          <p className="text-xs text-mute">{t('contractorMerge.access_note')}</p>
          <p className="text-sm" data-testid="cm-access-state">{t(access.data.templates_owner ? 'contractorMerge.access_is_on' : 'contractorMerge.access_is_off')}</p>
          <button className="btn" data-testid="cm-access-change" onClick={() => setAccessOpen(true)}>{t('contractorMerge.access_change')}</button>
          {accessOpen && (
            <FormDialog open onClose={() => setAccessOpen(false)} testid="cm-access-dialog" title={t('contractorMerge.access_reason')} busy={setAccess.isPending} error={setAccess.isError ? errText(setAccess.error, t) : null}
              onSubmit={(reason) => setAccess.mutate({ version: access.data!.version, templates_owner: !access.data!.templates_owner, reason }, { onSuccess: () => { toast(t('settings.audited')); setAccessOpen(false); } })} />
          )}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">{t('contractorMerge.keep')}<input className="input mt-1 font-normal" data-testid="cm-keep" value={names.keep} onChange={(e) => setNames({ ...names, keep: e.target.value })} /></label>
        <label className="text-sm font-semibold">{t('contractorMerge.duplicate')}<input className="input mt-1 font-normal" data-testid="cm-dup" value={names.duplicate} onChange={(e) => setNames({ ...names, duplicate: e.target.value })} /></label>
        <button className="btn" data-testid="cm-find" disabled={!names.keep.trim() || !names.duplicate.trim()} onClick={() => { setDone(null); setAsked({ keep: names.keep.trim(), duplicate: names.duplicate.trim() }); }}>{t('contractorMerge.preview')}</button>
      </div>
      {asked && <QueryFallback queries={[preview]} testid="cm-loading" />}
      {p && (
        <div className="space-y-2" data-testid="cm-preview">
          <p className="text-sm">{p.keep?.name} &larr; {p.duplicate?.name}</p>
          {(p.moves ?? []).length > 0 && <div><h3 className="text-sm font-semibold">{t('contractorMerge.moves')}</h3><ul>{(p.moves ?? []).map((x) => <li key={`${x.table}.${x.column}`} className="mono text-xs">{x.table}.{x.column}: {x.rows}</li>)}</ul></div>}
          <p className="text-xs text-mute" data-testid="cm-aliases">{t('contractorMerge.aliases', { n: p.aliases ?? 0 })}</p>
          {p.conflicts.map((c, i) => <p key={i} role="alert" className="text-xs text-lateInk" data-testid="cm-conflict">{t(`contractorMerge.conflict.${c.code}`, { defaultValue: c.code })}{c.table ? ` (${c.table})` : ''}</p>)}
          <button className="btn btn-accent" data-testid="cm-merge" disabled={!p.ok} onClick={() => setOpen(true)}>{t('contractorMerge.merge')}</button>
        </div>
      )}
      {done && <p className="text-sm text-okInk" role="status" data-testid="cm-done">{done}</p>}
      {open && asked && (
        <FormDialog open onClose={() => setOpen(false)} testid="cm-dialog" title={t('contractorMerge.title')} busy={merge.isPending} error={merge.isError ? errText(merge.error, t) : null}
          onSubmit={(reason) => merge.mutate({ ...asked, reason }, {
            onSuccess: (r) => { toast(t('settings.audited')); setOpen(false); setDone(t('contractorMerge.done', { dup: r.duplicate.name, keep: r.keep.name })); setAsked(null); },
          })} />
      )}
      {log.data && (
        <div data-testid="cm-log">
          <h3 className="text-sm font-semibold">{t('contractorMerge.log')}</h3>
          {log.data.items.map((m) => <p key={m.duplicate_id} className="text-sm text-mute">{t('contractorMerge.log_row', { dup: m.duplicate_name, keep: m.keep_name, by: m.merged_by ?? '—', at: m.merged_at ? m.merged_at.slice(0, 10) : '—' })}</p>)}
          {!log.data.items.length && <p className="text-sm text-mute">{t('contractorMerge.log_none')}</p>}
        </div>
      )}
    </section>
  );
}
