import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLinkDeriveRules, useSaveLinkDeriveRules, useRegisterLinkCatalogue, type LinkDeriveRule } from '@/api/registerLinks';
import { useRegisterDefs } from '@/api/registers';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/**
 * L1: Settings > Registers > Links > Auto-fill. A rule copies one field of the linked record into a field of the record that holds the link, when that field is still empty
 * (for example the company type or the region of the order into the delivery). The form fills the field the moment the link is picked; the person can change it. A rule
 * is switched off, never removed. Every change needs a reason and is audited (setting `registers.link_derive`).
 */
export function LinkDerivePanel() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useLinkDeriveRules();
  const cat = useRegisterLinkCatalogue();
  const defs = useRegisterDefs();
  const save = useSaveLinkDeriveRules();
  const [dlg, setDlg] = useState<{ k: 'toggle'; i: number } | { k: 'add' } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [add, setAdd] = useState({ link: '', from_field: '', to_field: '' });
  if (q.isError || !q.data) return null;
  const ar = i18n.language === 'ar';
  const rules = q.data.rules;
  const regs = defs.data ?? [];
  const nameOf = (k: string) => { const d = regs.find((x) => x.register_key === k); return d ? (ar && d.name_ar) || d.name_en : k; };
  const links = (cat.data?.links ?? []).filter((l) => l.enabled !== false);
  const sel = links.find((l) => `${l.from_register}.${l.field}` === add.link);
  const fieldsOf = (reg: string | undefined) => regs.find((d) => d.register_key === reg)?.fields ?? [];
  const fromFields = fieldsOf(sel?.to_register);
  const fromType = fromFields.find((f) => f.code === add.from_field)?.type;
  const toFields = fieldsOf(sel?.from_register).filter((f) => f.code !== sel?.field && (!fromType || f.type === fromType));
  const close = () => { setDlg(null); setErr(null); };
  const run = async (next: LinkDeriveRule[], reason: string) => {
    setErr(null);
    try { await save.mutateAsync({ version: q.data.version, body: { rules: next, reason } }); toast(t('links.saved')); close(); } catch (e) { setErr(errText(e, t)); }
  };
  return (
    <div className="card space-y-3 p-4" data-testid="link-derive-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('links.derive_title')}</h2>
        {cat.data?.can_edit && <button type="button" className="btn ms-auto" data-testid="derive-add" onClick={() => { setAdd({ link: '', from_field: '', to_field: '' }); setDlg({ k: 'add' }); }}>{t('links.derive_add')}</button>}
      </div>
      <p className="text-sm text-mute">{t('links.derive_note')}</p>
      {rules.length === 0 ? <p className="text-mute" data-testid="derive-none">{t('links.derive_none')}</p> : (
        <ul className="space-y-1 text-sm">
          {rules.map((r, i) => (
            <li key={`${r.register_key}.${r.field}.${r.to_field}`} className="flex flex-wrap items-center gap-2" data-testid={`derive-row-${r.register_key}-${r.field}-${r.to_field}`}>
              <span className="font-semibold">{nameOf(r.register_key)}</span><code>{r.field}</code>
              <span className="text-mute">→ {r.from_field} → {r.to_field}</span>
              <input type="checkbox" role="switch" aria-label={`${t('links.derive_enabled')} ${r.to_field}`} data-testid={`derive-enabled-${r.register_key}-${r.field}-${r.to_field}`}
                disabled={!cat.data?.can_edit} checked={r.enabled !== false} onChange={() => setDlg({ k: 'toggle', i })} />
            </li>
          ))}
        </ul>
      )}
      <FormDialog inline open={dlg?.k === 'toggle'} onClose={close} testid="derive-toggle-dialog" title={t('links.derive_toggle')} error={err} busy={save.isPending}
        onSubmit={(reason) => { if (dlg?.k !== 'toggle') return; const d = dlg; void run(rules.map((r, i) => (i === d.i ? { ...r, enabled: r.enabled === false } : r)), reason); }} />
      <FormDialog inline open={dlg?.k === 'add'} onClose={close} testid="derive-add-dialog" title={t('links.derive_add')} error={err} busy={save.isPending} disabled={!sel || !add.from_field || !add.to_field}
        onSubmit={(reason) => { if (!sel) return; void run([...rules, { register_key: sel.from_register, field: sel.field, from_field: add.from_field, to_field: add.to_field, enabled: true }], reason); }}>
        <Select className="input" data-testid="derive-add-link" aria-label={t('links.derive_link')} value={add.link} onChange={(e) => setAdd({ link: e.target.value, from_field: '', to_field: '' })}>
          <option value="">{t('links.choose')}</option>{links.map((l) => <option key={`${l.from_register}.${l.field}`} value={`${l.from_register}.${l.field}`}>{nameOf(l.from_register)} · {l.field}</option>)}
        </Select>
        <Select className="input" data-testid="derive-add-from" aria-label={t('links.derive_from')} value={add.from_field} onChange={(e) => setAdd({ ...add, from_field: e.target.value, to_field: '' })}>
          <option value="">{t('links.choose')}</option>{fromFields.map((f) => <option key={f.code} value={f.code}>{f.label_en} ({f.code})</option>)}
        </Select>
        <Select className="input" data-testid="derive-add-to" aria-label={t('links.derive_to')} value={add.to_field} onChange={(e) => setAdd({ ...add, to_field: e.target.value })}>
          <option value="">{t('links.choose')}</option>{toFields.map((f) => <option key={f.code} value={f.code}>{f.label_en} ({f.code})</option>)}
        </Select>
      </FormDialog>
    </div>
  );
}
