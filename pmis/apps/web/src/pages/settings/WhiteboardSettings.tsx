import { LayoutDashboard } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhiteboardSettings, useWhiteboardSettings } from '@/api/whiteboard';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; max_notes: number };

/**
 * Settings > Screens > Whiteboard (N-096, C-107; migration 8043, contract 0.15.8043). On by default. Off stops changing boards; reading stays. The limit is the most active
 * notes one board holds. A System Admin changes it with a reason and a step-up (audited).
 */
export function WhiteboardSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useWhiteboardSettings(), set = useSetWhiteboardSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="wb-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, max_notes: cur.max_notes };
  const v = draft ?? base;
  const valid = Number.isInteger(v.max_notes) && v.max_notes >= 10 && v.max_notes <= 1000;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-wb-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><LayoutDashboard size={16} aria-hidden />{t('wb.settings_title')}</h2>
        <p className="text-sm text-mute">{t('wb.settings_note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="wb-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('wb.enabled')}</span><span className="block text-xs text-mute">{t('wb.enabled_note')}</span></span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('wb.max_notes')}</span>
        <input type="number" min={10} max={1000} step={10} className="input mt-1 w-40" data-testid="wb-max-notes" disabled={ro || !v.enabled} value={v.max_notes} aria-invalid={!valid || undefined}
          onChange={(e) => patch({ max_notes: Number(e.target.value) })} />
        <span className="block text-xs text-mute">{t('wb.max_notes_note')}</span>
        {!valid && <span role="alert" className="block text-xs text-lateInk" data-testid="wb-max-notes-error">{t('wb.max_notes_error')}</span>}
      </label>
      <p className="text-xs text-mute" data-testid="wb-updated">
        {cur.updated_by && cur.updated_at ? t('wb.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('wb.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="wb-readonly">{t('wb.readonly')}</p>
        : <button className="btn btn-accent" data-testid="wb-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('wb.settings_title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wb-dialog" title={t('wb.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="wb-confirm">{t('wb.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
