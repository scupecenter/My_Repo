import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useQrLabelsSetting, useSetQrLabels, type QrLabelsPublic, type QrSize } from '@/api/qrLabels';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Registers (migration 1449, contract 0.15.1449): printable QR labels and scan-to-open. A switch, off by default, the registers that get a label (tools and
 * equipment to begin with), the warehouse items, the names on the label and its size. System Admin only; saving needs a reason and step-up.
 */
export function QrLabelsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useQrLabelsSetting(), set = useSetQrLabels();
  const defs = useRegisterDefs();
  const [draft, setDraft] = useState<QrLabelsPublic | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="qr-labels-loading" />;
  const cur = q.data;
  const base: QrLabelsPublic = { enabled: cur.enabled, register_keys: cur.register_keys, warehouse_items: cur.warehouse_items, show_names: cur.show_names, size: cur.size };
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const toggleKey = (k: string, on: boolean) => setDraft({ ...d, register_keys: on ? [...d.register_keys.filter((x) => x !== k), k] : d.register_keys.filter((x) => x !== k) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-qr-labels">
      <h2 className="font-bold">{t('qrlabel.settings_title')}</h2>
      <p className="text-sm text-mute">{t('qrlabel.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="qr-labels-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qr-labels-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('qrlabel.enabled')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qr-labels-items" checked={d.warehouse_items} onChange={(e) => setDraft({ ...d, warehouse_items: e.target.checked })} />{t('qrlabel.items')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qr-labels-names" checked={d.show_names} onChange={(e) => setDraft({ ...d, show_names: e.target.checked })} />{t('qrlabel.names')}</label>
      <label className="flex items-center gap-2 text-sm">{t('qrlabel.size')}
        <select className="input w-auto" data-testid="qr-labels-size" value={d.size} onChange={(e) => setDraft({ ...d, size: e.target.value as QrSize })}>
          {(['small', 'medium', 'large'] as const).map((s) => <option key={s} value={s}>{t(`qrlabel.size_${s}`)}</option>)}
        </select>
      </label>
      <fieldset className="space-y-1" data-testid="qr-labels-registers"><legend className="text-sm font-semibold">{t('qrlabel.registers')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {(defs.data ?? []).map((r) => (
            <label key={r.register_key} className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid={`qr-labels-reg-${r.register_key}`} checked={d.register_keys.includes(r.register_key)} onChange={(e) => toggleKey(r.register_key, e.target.checked)} />{(i18n.language === 'ar' && r.name_ar) || r.name_en}</label>
          ))}
        </div>
      </fieldset>
      <button className="btn btn-accent" data-testid="qr-labels-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="qr-labels-dialog" title={t('qrlabel.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, ...d }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('qrlabel.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
