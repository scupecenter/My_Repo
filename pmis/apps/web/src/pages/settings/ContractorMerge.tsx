import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useContractorMerge, useContractorMergeLog, useContractorMergePreview, useDuplicateMergeSettings, useSetDuplicateMergeSettings } from '@/api/contractorMerge';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Imports > Merge duplicate contractors (migration 10840, contract 0.15.10840). Name the contractor that stays and the duplicate; the preview shows the tables and rows
 * that would move, the aliases that follow and what makes the merge refuse. The merge repoints the references, hides the duplicate and audits the counts. Nothing is deleted.
 * Same door as the site merge: the System Admin, or a holder of templates edit while the setting allows it.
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
  const settings = useDuplicateMergeSettings();
  const setSettings = useSetDuplicateMergeSettings();
  type Draft = { enabled: boolean; similarity: number; candidate: number; requirePreview: boolean; requireReason: boolean };
  const [draftEdits, setDraft] = useState<Draft | null>(null);
  const draft: Draft = draftEdits ?? (settings.data
    ? { enabled: settings.data.enabled, similarity: Math.round(settings.data.similarity_threshold * 100),
        candidate: Math.round(settings.data.candidate_threshold * 100), requirePreview: settings.data.require_preview, requireReason: settings.data.require_reason }
    : { enabled: false, similarity: 90, candidate: 40, requirePreview: true, requireReason: true });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const p = preview.data;
  const pct = (v?: number) => `${Math.round((v ?? 0) * 100)}%`;
  return (
    <section className="card space-y-3 p-4" data-testid="page-contractor-merge">
      <h2 className="font-bold">{t('contractorMerge.title')}</h2>
      <p className="text-sm text-mute">{t('contractorMerge.note')}</p>
      {settings.data && (
        <div className="space-y-2 border-t border-line pt-3" data-testid="cm-settings">
          <h3 className="text-sm font-semibold">{t('contractorMerge.settings_title')}</h3>
          <p className="text-sm text-mute">{t('contractorMerge.settings_note')}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" data-testid="cm-set-enabled" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />{t('contractorMerge.settings_enabled')}</label>
            <label className="text-sm font-semibold">{t('contractorMerge.similarity_threshold')}<input type="number" min={0} max={100} className="input mt-1 font-normal" data-testid="cm-set-similarity" value={draft.similarity} onChange={(e) => setDraft({ ...draft, similarity: Number(e.target.value) })} /></label>
            <label className="text-sm font-semibold">{t('contractorMerge.candidate_threshold')}<input type="number" min={0} max={100} className="input mt-1 font-normal" data-testid="cm-set-candidate" value={draft.candidate} onChange={(e) => setDraft({ ...draft, candidate: Number(e.target.value) })} /></label>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" data-testid="cm-set-require-preview" checked={draft.requirePreview} onChange={(e) => setDraft({ ...draft, requirePreview: e.target.checked })} />{t('contractorMerge.require_preview')}</label>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" data-testid="cm-set-require-reason" checked={draft.requireReason} onChange={(e) => setDraft({ ...draft, requireReason: e.target.checked })} />{t('contractorMerge.require_reason')}</label>
            <button className="btn" data-testid="cm-set-save" disabled={draft.candidate > draft.similarity || draft.similarity < 0 || draft.similarity > 100 || draft.candidate < 0 || draft.candidate > 100} onClick={() => setSettingsOpen(true)}>{t('contractorMerge.settings_save')}</button>
          </div>
          {settingsOpen && (
            <FormDialog open onClose={() => setSettingsOpen(false)} testid="cm-settings-dialog" title={t('contractorMerge.settings_title')} busy={setSettings.isPending} error={setSettings.isError ? errText(setSettings.error, t) : null}
              onSubmit={(reason) => setSettings.mutate({ version: settings.data!.version, body: { enabled: draft.enabled, similarity_threshold: draft.similarity / 100, candidate_threshold: draft.candidate / 100, require_preview: draft.requirePreview, require_reason: draft.requireReason, reason } },
                { onSuccess: () => { toast(t('settings.audited')); setSettingsOpen(false); } })} />
          )}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">{t('contractorMerge.keep')}<input className="input mt-1 font-normal" data-testid="cm-keep" value={names.keep} onChange={(e) => setNames({ ...names, keep: e.target.value })} /></label>
        <label className="text-sm font-semibold">{t('contractorMerge.duplicate')}<input className="input mt-1 font-normal" data-testid="cm-dup" value={names.duplicate} onChange={(e) => setNames({ ...names, duplicate: e.target.value })} /></label>
        <button className="btn" data-testid="cm-find" disabled={!names.keep.trim() || !names.duplicate.trim()} onClick={() => { setDone(null); setAsked({ keep: names.keep.trim(), duplicate: names.duplicate.trim() }); }}>{t('contractorMerge.preview')}</button>
        {settings.data && !settings.data.require_preview && <button className="btn btn-accent" data-testid="cm-merge-direct" disabled={!names.keep.trim() || !names.duplicate.trim()} onClick={() => { setDone(null); setAsked({ keep: names.keep.trim(), duplicate: names.duplicate.trim() }); setOpen(true); }}>{t('contractorMerge.merge')}</button>}
      </div>
      {asked && <QueryFallback queries={[preview]} testid="cm-loading" />}
      {p && (
        <div className="space-y-2" data-testid="cm-preview">
          <p className="text-sm">{p.keep?.name} &larr; {p.duplicate?.name}</p>
          {(p.moves ?? []).length > 0 && <div><h3 className="text-sm font-semibold">{t('contractorMerge.moves')}</h3><ul>{(p.moves ?? []).map((x) => <li key={`${x.table}.${x.column}`} className="mono text-xs">{x.table}.{x.column}: {x.rows}</li>)}</ul></div>}
          <p className="text-xs text-mute" data-testid="cm-aliases">{t('contractorMerge.aliases', { n: p.aliases ?? 0 })}</p>
          {p.similarity !== undefined && <p className="text-xs text-mute" data-testid="cm-similarity">{t('contractorMerge.similarity_result', { similarity: pct(p.similarity), threshold: pct(p.duplicate_merge?.similarity_threshold) })}{p.auto_suggested ? ` ${t('contractorMerge.auto_suggested')}` : p.is_candidate ? ` ${t('contractorMerge.candidate_only')}` : ` ${t('contractorMerge.below_candidate')}`}</p>}
          {p.conflicts.map((c, i) => <p key={i} role="alert" className="text-xs text-lateInk" data-testid="cm-conflict">{t(`contractorMerge.conflict.${c.code}`, { defaultValue: c.code })}{c.table ? ` (${c.table})` : ''}</p>)}
          <button className="btn btn-accent" data-testid="cm-merge" disabled={!p.ok} onClick={() => setOpen(true)}>{t('contractorMerge.merge')}</button>
        </div>
      )}
      {done && <p className="text-sm text-okInk" role="status" data-testid="cm-done">{done}</p>}
      {open && asked && (
        <FormDialog open onClose={() => setOpen(false)} testid="cm-dialog" title={t('contractorMerge.title')} withReason={settings.data?.require_reason ?? true} busy={merge.isPending} error={merge.isError ? errText(merge.error, t) : null}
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
