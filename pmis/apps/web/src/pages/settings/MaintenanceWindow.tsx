import { Wrench } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMaintenanceWindow, useSetMaintenanceWindow } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { starts: string; ends: string; text_en: string; text_ar: string; announce: boolean };

const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const toIso = (local: string) => (local ? new Date(local).toISOString() : null);

/**
 * Settings > Data > Maintenance window (N-108, announce part; migration 0894, contract 0.15.894). A scheduled window with a text in
 * English and Arabic: from the save until the end has passed, a banner on every screen says when the workspace is down, and on
 * request one announcement goes to everyone through the usual Announcements path. It blocks nothing: sign-in blocking is a
 * separate change with its own switch. A System Admin changes it with a reason and a step-up (audited).
 */
export function MaintenanceWindowSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMaintenanceWindow(), set = useSetMaintenanceWindow();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="maint-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? { starts: toLocal(cur.starts_at), ends: toLocal(cur.ends_at), text_en: cur.text_en, text_ar: cur.text_ar, announce: false };
  const clean = (d: Draft): Draft => ({ starts: d.starts, ends: d.ends, text_en: d.text_en.trim(), text_ar: d.text_ar.trim(), announce: d.announce });
  const dirty = JSON.stringify(clean(v)) !== JSON.stringify(clean({ starts: toLocal(cur.starts_at), ends: toLocal(cur.ends_at), text_en: cur.text_en, text_ar: cur.text_ar, announce: false }));
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const save = (reason: string, done?: (ok: boolean) => void) => {
    const c = clean(v);
    set.mutate({ version: cur.version, starts_at: toIso(c.starts), ends_at: toIso(c.ends), text_en: c.text_en, text_ar: c.text_ar, announce: c.announce, reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-maintenance-window">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Wrench size={16} aria-hidden />{t('maint.title')}</h2>
        <p className="text-sm text-mute">{t('maint.note')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="mw-starts">{t('maint.starts')}</label>
          <input id="mw-starts" type="datetime-local" dir="ltr" className="input mt-1 w-full" data-testid="maint-starts" disabled={ro} value={v.starts} onChange={(e) => patch({ starts: e.target.value })} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="mw-ends">{t('maint.ends')}</label>
          <input id="mw-ends" type="datetime-local" dir="ltr" className="input mt-1 w-full" data-testid="maint-ends" disabled={ro} value={v.ends} onChange={(e) => patch({ ends: e.target.value })} /></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="mw-en">{t('maint.text_en')}</label>
          <input id="mw-en" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="maint-text-en" disabled={ro} value={v.text_en} onChange={(e) => patch({ text_en: e.target.value })} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="mw-ar">{t('maint.text_ar')}</label>
          <input id="mw-ar" dir="rtl" maxLength={200} className="input mt-1 w-full" data-testid="maint-text-ar" disabled={ro} value={v.text_ar} onChange={(e) => patch({ text_ar: e.target.value })} /></div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="maint-announce" disabled={ro} checked={v.announce} onChange={(e) => patch({ announce: e.target.checked })} />
        <span><span className="font-semibold">{t('maint.announce')}</span><span className="block text-xs text-mute">{t('maint.announce_note')}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="maint-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('maint.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="maint-readonly">{t('training.readonly')}</p>
        : <button className="btn btn-accent" data-testid="maint-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('maint.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="maint-dialog" title={t('maint.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="maint-confirm">{t('maint.confirm', { announce: t(v.announce ? 'locks.on' : 'locks.off') })}</p>
        </FormDialog>
      )}
    </section>
  );
}
