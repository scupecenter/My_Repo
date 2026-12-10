import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGecolParity, useSetGecolParity } from '@/api/p4c';
import { errText, FormDialog } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Registers, grid power requests (contract 0.15.5002). Two switches, both off by default: let Procurement take grid power (GECOL) requests and fill the PR number
 * and link of a GECOL record from them, and hold the approval of a GECOL record until every required request is approved.
 */
export function GecolParityScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useGecolParity(), set = useSetGecolParity();
  const [draft, setDraft] = useState<{ enabled: boolean; guard_approval: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-gecol-parity"><QueryFallback queries={[q]} testid="gecol-parity-loading" /></section>;
  const cur = draft ?? { enabled: q.data.enabled, guard_approval: q.data.guard_approval };
  return (
    <section className="card space-y-3 p-4" data-testid="page-gecol-parity">
      <h2 className="font-bold">{t('gecolParity.title')}</h2>
      <p className="text-sm text-mute">{t('gecolParity.note')}</p>
      <p className="mono text-xs text-mute" data-testid="gecol-parity-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="gecol-parity-enabled" checked={cur.enabled} onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })} />{t('gecolParity.enabled')}
      </label>
      <p className="ps-6 text-xs text-mute">{t('gecolParity.enabled_hint')}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="gecol-parity-guard" checked={cur.guard_approval} onChange={(e) => setDraft({ ...cur, guard_approval: e.target.checked })} />{t('gecolParity.guard')}
      </label>
      <p className="ps-6 text-xs text-mute">{t('gecolParity.guard_hint')}</p>
      <button className="btn btn-accent" data-testid="gecol-parity-save" disabled={!draft} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data?.version ?? 0, body: { ...cur, reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="gecol-parity-dialog" title={t('gecolParity.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { ...cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
