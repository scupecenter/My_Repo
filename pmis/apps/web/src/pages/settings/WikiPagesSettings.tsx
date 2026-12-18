import { BookOpenText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWikiSettings, useWikiSettings } from '@/api/wiki';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; max_body: number };

/**
 * Settings > Documents > Pages (N-096, C-098; migration 0834, contract 0.15.834). On by default. Off stops writing and hiding pages; reading stays. The page size is the most
 * characters one page holds. A System Admin changes it with a reason and a step-up (audited).
 */
export function WikiPagesSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useWikiSettings(), set = useSetWikiSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="wiki-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, max_body: cur.max_body };
  const v = draft ?? base;
  const valid = Number.isInteger(v.max_body) && v.max_body >= 1000 && v.max_body <= 100000;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-wiki-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><BookOpenText size={16} aria-hidden />{t('wiki.settings_title')}</h2>
        <p className="text-sm text-mute">{t('wiki.settings_note')}</p>
      </div>
      <label aria-label={t('wiki.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="wiki-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('wiki.enabled')}</span><span className="block text-xs text-mute">{t('wiki.enabled_note')}</span></span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('wiki.max_body')}</span>
        <input type="number" min={1000} max={100000} step={1000} className="input mt-1 w-40" data-testid="wiki-max-body" disabled={ro || !v.enabled} value={v.max_body} aria-invalid={!valid || undefined}
          onChange={(e) => patch({ max_body: Number(e.target.value) })} />
        <span className="block text-xs text-mute">{t('wiki.max_body_note')}</span>
        {!valid && <span role="alert" className="block text-xs text-lateInk" data-testid="wiki-max-body-error">{t('wiki.max_body_error')}</span>}
      </label>
      <p className="text-xs text-mute" data-testid="wiki-updated">
        {cur.updated_by && cur.updated_at ? t('wiki.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('wiki.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="wiki-readonly">{t('wiki.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="wiki-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('wiki.settings_title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wiki-dialog" title={t('wiki.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="wiki-confirm">{t('wiki.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
