import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHlcDeclaredLink, useSetHlcDeclaredLink } from '@/api/p4c';
import { errText, FormDialog } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Registers, optical fiber declared link (contract 0.15.5003). One switch, off by default: a request picked by hand on an optical fiber record stays
 * instead of being replaced by the derived value.
 */
export function HlcDeclaredLinkScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useHlcDeclaredLink(), set = useSetHlcDeclaredLink();
  const [draft, setDraft] = useState<{ enabled: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-hlc-declared-link"><QueryFallback queries={[q]} testid="hlc-declared-link-loading" /></section>;
  const cur = draft ?? { enabled: q.data.enabled };
  return (
    <section className="card space-y-3 p-4" data-testid="page-hlc-declared-link">
      <h2 className="font-bold">{t('hlcDeclaredLink.title')}</h2>
      <p className="text-sm text-mute">{t('hlcDeclaredLink.note')}</p>
      <p className="mono text-xs text-mute" data-testid="hlc-declared-link-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="hlc-declared-link-enabled" checked={cur.enabled} onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })} />{t('hlcDeclaredLink.enabled')}
      </label>
      <p className="ps-6 text-xs text-mute">{t('hlcDeclaredLink.enabled_hint')}</p>
      <button className="btn btn-accent" data-testid="hlc-declared-link-save" disabled={!draft} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data?.version ?? 0, body: { ...cur, reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="hlc-declared-link-dialog" title={t('hlcDeclaredLink.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { ...cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
