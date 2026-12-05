import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSnagSeverities, useSnagSeverities, type SnagSeverity } from '@/api/qc';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * C3-06 (a): Settings > Registers > QC snag severities (contract 0.12.4, Q233). The severity catalogue of QC snags:
 * the names, whether an open snag of the severity blocks, and whether it is active. A code in the catalogue cannot be
 * left out (deactivate it instead); the server refuses a missing code. The Severity list in Settings > Lists mirrors
 * this catalogue and points here. Read: GET /snag-severities. Write: PUT with a reason and If-Match, audited.
 */
export function SnagSeverities() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSnagSeverities(), save = useSaveSnagSeverities();
  const [rows, setRows] = useState<SnagSeverity[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-snag-severities"><QueryFallback queries={[q]} testid="ss-loading" /></section>;
  const list = rows ?? q.data.items;
  const errs = fieldErrors(save.error);
  const set = (code: string, p: Partial<SnagSeverity>) => setRows(list.map((x) => (x.code === code ? { ...x, ...p } : x)));
  const valid = list.length > 0 && list.every((x) => x.name_en.trim().length >= 2);
  const body = (reason: string) => ({ version: q.data.version, reason, items: list.map(({ code, name_en, name_ar, blocks, is_active }) => ({ code, name_en: name_en.trim(), name_ar: name_ar?.trim() ? name_ar.trim() : null, blocks, is_active })) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-snag-severities">
      <h2 className="font-bold">{t('snagSeverities.title')}</h2>
      <p className="text-sm text-mute">{t('snagSeverities.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><th className="text-start">{t('snagSeverities.code')}</th><th className="text-start">{t('snagSeverities.name_en')}</th><th className="text-start">{t('snagSeverities.name_ar')}</th><th className="text-start">{t('snagSeverities.blocks')}</th><th className="text-start">{t('snagSeverities.active')}</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.code} data-testid={`ss-row-${x.code}`} className={x.is_active ? '' : 'opacity-60'}>
                <td className="mono font-semibold">{x.code}</td>
                <td><input className="input" aria-label={t('snagSeverities.name_en')} data-testid={`ss-name-en-${x.code}`} value={x.name_en} onChange={(e) => set(x.code, { name_en: e.target.value })} /></td>
                <td><input className="input" aria-label={t('snagSeverities.name_ar')} data-testid={`ss-name-ar-${x.code}`} value={x.name_ar ?? ''} onChange={(e) => set(x.code, { name_ar: e.target.value || null })} /></td>
                <td><input type="checkbox" aria-label={t('snagSeverities.blocks')} data-testid={`ss-blocks-${x.code}`} checked={x.blocks} onChange={(e) => set(x.code, { blocks: e.target.checked })} /></td>
                <td><input type="checkbox" aria-label={t('snagSeverities.active')} data-testid={`ss-active-${x.code}`} checked={x.is_active} onChange={(e) => set(x.code, { is_active: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <p className="p-2 text-sm text-mute" data-testid="ss-empty">{t('snagSeverities.empty')}</p>}
      </div>
      <p className="text-xs text-mute">{t('snagSeverities.blocks_hint')}</p>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid="ss-version">{t('scopeMatch.version', { version: q.data.version })}</p>
      <button className="btn btn-accent" data-testid="ss-save" disabled={!rows || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!rows} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ss-dialog" title={t('snagSeverities.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
