import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useSetSignoffSetting, useSignoffSetting, type SignoffCorner, type SignoffPage } from '@/api/signoff';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Documents (migration 1453, contract 0.15.1453): electronic sign-off of documents. A switch, off by default, the number of
 * sign-off levels (1 or 2, capped per document by the approval levels of its task) and where the stamp lands (corner and page).
 * System Admin only; saving needs a reason and step-up.
 */
export function SignoffSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSignoffSetting(), set = useSetSignoffSetting();
  const [draft, setDraft] = useState<{ enabled: boolean; steps: 1 | 2; corner: SignoffCorner; page: SignoffPage } | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="signoff-loading" />;
  const cur = q.data;
  const base = { enabled: cur.enabled, steps: cur.steps, corner: cur.corner, page: cur.page };
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  return (
    <section className="card space-y-3 p-4" data-testid="page-signoff">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, ...d }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <h2 className="font-bold">{t('signoff.settings_title')}</h2>
      <p className="text-sm text-mute">{t('signoff.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="signoff-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="signoff-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('signoff.enabled')}</label>
      <label className="flex items-center gap-2 text-sm">{t('signoff.steps')}
        <select className="input w-auto" data-testid="signoff-steps" value={d.steps} onChange={(e) => setDraft({ ...d, steps: Number(e.target.value) as 1 | 2 })}>
          {([1, 2] as const).map((n) => <option key={n} value={n}>{t(`signoff.steps_${n}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">{t('signoff.corner')}
        <select className="input w-auto" data-testid="signoff-corner" value={d.corner} onChange={(e) => setDraft({ ...d, corner: e.target.value as SignoffCorner })}>
          {(['bottom_right', 'bottom_left'] as const).map((c) => <option key={c} value={c}>{t(`signoff.corner_${c}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">{t('signoff.page')}
        <select className="input w-auto" data-testid="signoff-page" value={d.page} onChange={(e) => setDraft({ ...d, page: e.target.value as SignoffPage })}>
          {(['last', 'first'] as const).map((p) => <option key={p} value={p}>{t(`signoff.page_${p}`)}</option>)}
        </select>
      </label>
      <button className="btn btn-accent" data-testid="signoff-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="signoff-dialog" title={t('signoff.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, ...d }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('signoff.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
