import { FileText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectDrafts } from '@/api/types';
import { useConnectDraftsSettings, useSetConnectDraftsSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > Drafts (migration 8077, contract 0.15.9878; design docs/spec/connect-external-drafts.md).
 * OFF by default: while off, the composer keeps no drafts. Every option of the shape is editable here; a change takes
 * a reason and a step-up and is audited (who, when, old and new value). Read-only without the admin.settings right.
 * A draft is personal and private to its author and is never an audit row; the audit trail starts when the message lands.
 */
export function ConnectDraftsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectDraftsSettings(), set = useSetConnectDraftsSettings();
  const [draft, setDraft] = useState<ConnectDrafts | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="dr-set-loading" />;
  const cur = q.data;
  const base: ConnectDrafts = { enabled: cur.enabled, max_draft_chars: cur.max_draft_chars, save_debounce_ms: cur.save_debounce_ms };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectDrafts>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-drafts-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><FileText size={16} aria-hidden />{t('dr_set.title')}</h2>
        <p className="text-sm text-mute">{t('dr_set.note')}</p>
      </div>
      <label aria-label={t('dr_set.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="dr-set-enabled" disabled={ro} checked={!!v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('dr_set.enabled')}</span><span className="block text-xs text-mute">{t('dr_set.enabled_note')}</span></span>
      </label>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('dr_set.options')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('dr_set.cap')}
          <input type="number" min={100} max={50000} step={100} className="input w-28" data-testid="dr-set-cap" value={v.max_draft_chars ?? 10000}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 100) patch({ max_draft_chars: Math.min(50000, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('dr_set.cap_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('dr_set.debounce')}
          <input type="number" min={250} max={10000} step={250} className="input w-28" data-testid="dr-set-debounce" value={v.save_debounce_ms ?? 1500}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 250) patch({ save_debounce_ms: Math.min(10000, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('dr_set.debounce_note')}</span></label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="dr-set-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="dr-set-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="dr-set-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('dr_set.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dr-set-dialog" title={t('dr_set.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="dr-set-confirm">{t('dr_set.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
