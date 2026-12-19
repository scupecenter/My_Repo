import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompanyDocumentTypes, useSaveCompanyDocumentTypes, type CompanyDocumentType } from '@/api/companies';
import { QueryFallback } from '@/components/States';
import { fieldErrors } from '@/lib/fields';
import { Switch } from '@/components/ui';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { CompanyListSave, CompanyNewRow } from './CompanyCodeList';

/**
 * Settings > Registers > Contractors > Documents (Companies K3): the one list of document types of a company (commercial registration, tax, insurance, safety, trade licence,
 * ISO, staff certificates): label EN/AR, the company types it is required for (empty until set), the alert lead days. A type is hidden, never deleted.
 */
export function CompanyDocumentTypes() {
  const { t } = useTranslation();
  const q = useCompanyDocumentTypes(), save = useSaveCompanyDocumentTypes();
  const [rows, setRows] = useState<CompanyDocumentType[] | null>(null);
  const [n, setN] = useState({ code: '', label_en: '', label_ar: '' });
  if (!q.data) return <section className="card p-4" data-testid="page-company-doc-types"><QueryFallback queries={[q]} testid="cdt-loading" /></section>;
  const list = rows ?? q.data.types;
  const can = q.data.can_edit;
  const errs = fieldErrors(save.error);
  const set = (code: string, p: Partial<CompanyDocumentType>) => setRows((cur) => (cur ?? q.data.types).map((x) => (x.code === code ? { ...x, ...p } : x)));
  const body = (reason: string) => ({ version: q.data.version, body: { reason, types: list } });
  const cols: StdCol<CompanyDocumentType>[] = [
    { id: 'en', paste: (x) => ({ edit: can ? { input: 'text', initial: x.label_en } : null, save: (v) => set(x.code, { label_en: String(v) }) }), label: t('companyDocs.label_en'), w: 220, pinned: true, edit: true, card: 'title', text: (x) => x.label_en, cell: (x) => <input className="input" disabled={!can} aria-label={t('companyDocs.label_en')} data-testid={`cdt-en-${x.code}`} value={x.label_en} onChange={(e) => set(x.code, { label_en: e.target.value })} /> },
    { id: 'ar', paste: (x) => ({ edit: can ? { input: 'text', initial: x.label_ar ?? '' } : null, save: (v) => set(x.code, { label_ar: String(v) }) }), label: t('companyDocs.label_ar'), w: 220, edit: true, text: (x) => x.label_ar ?? '', cell: (x) => <input className="input" dir="rtl" disabled={!can} aria-label={t('companyDocs.label_ar')} data-testid={`cdt-ar-${x.code}`} value={x.label_ar ?? ''} onChange={(e) => set(x.code, { label_ar: e.target.value })} /> },
    { id: 'req', paste: (x) => ({
      edit: can ? { input: 'text', initial: x.required_for.join(', ') } : null,
      check: (raw) => {
        const want = raw.split(/[,;\n]/).map((v) => v.trim()).filter(Boolean);
        const known = q.data.party_types;
        return want.every((v) => known.includes(v)) ? { ok: true, value: known.filter((k) => want.includes(k)).join(', ') } : { ok: false };
      },
      save: (v) => set(x.code, { required_for: String(v) === '' ? [] : String(v).split(', ') }),
    }), label: t('companyDocs.required_for'), w: 280, edit: true, multi: true, multi: true, text: (x) => x.required_for.join(', '), cell: (x) => (
      <div className="flex flex-wrap gap-2">
        {q.data.party_types.map((pt) => (
          <label key={pt} className="flex items-center gap-1"><input type="checkbox" disabled={!can} data-testid={`cdt-req-${x.code}-${pt}`} checked={x.required_for.includes(pt)}
            onChange={(e) => set(x.code, { required_for: e.target.checked ? [...x.required_for, pt] : x.required_for.filter((v) => v !== pt) })} />{pt}</label>
        ))}
      </div>) },
    { id: 'lead', paste: (x) => ({ edit: can ? { input: 'number', initial: String(x.lead_days) } : null, save: (v) => set(x.code, { lead_days: Math.min(365, Math.max(0, Math.trunc(Number(v)))) }) }), label: t('companyDocs.lead_days'), w: 110, edit: true, num: (x) => x.lead_days, text: (x) => String(x.lead_days), cell: (x) => <input type="number" min={0} max={365} className="input w-20" disabled={!can} aria-label={t('companyDocs.lead_days')} data-testid={`cdt-lead-${x.code}`} value={x.lead_days} onChange={(e) => set(x.code, { lead_days: Number(e.target.value) })} /> },
    { id: 'shown', paste: (x) => ({ edit: can ? { input: 'boolean', initial: x.is_active ? 'yes' : 'no' } : null, save: (v) => set(x.code, { is_active: v === true }) }), label: t('companyDocs.shown'), w: 90, edit: true, card: 'status', text: (x) => (x.is_active ? t('wh.yes') : t('wh.no')), cell: (x) => <Switch aria-label={t('companyDocs.shown')} disabled={!can} data-testid={`cdt-active-${x.code}`} checked={x.is_active} onChange={(e) => set(x.code, { is_active: e.target.checked })} /> },
  ];
  const addable = /^[a-z][a-z0-9_]{1,40}$/.test(n.code) && n.label_en.trim() !== '' && !list.some((x) => x.code === n.code);
  return (
    <section className="card space-y-3 p-4" data-testid="page-company-doc-types">
      <h2 className="font-bold">{t('companyDocs.types_title')}</h2>
      <p className="text-sm text-mute">{t('companyDocs.types_note')}</p>
      <StandardTable<CompanyDocumentType> screen="company-document-types" testid="cdt-table" cols={cols} rows={list} rowId={(x) => x.code} rowTestId={(x) => `cdt-row-${x.code}`} rowAttrs={(x) => ({ 'data-active': String(x.is_active) })} noun="items" exportName="company-document-types" />
      <CompanyNewRow prefix="cdt" can={can} n={n} setN={setN} addable={addable}
        onAdd={() => { setRows([...list, { code: n.code, label_en: n.label_en.trim(), label_ar: n.label_ar.trim() || null, required_for: [], lead_days: 30, has_expiry: true, is_active: true }]); setN({ code: '', label_en: '', label_ar: '' }); }} />
      <CompanyListSave prefix="cdt" titleKey="companyDocs.types_title" can={can} dirty={!!rows} errs={errs} version={q.data.version} save={save} body={body} onSaved={() => setRows(null)} />
    </section>
  );
}
