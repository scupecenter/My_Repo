import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompanyContacts } from '@/api/companies';
import { useContractorCompanies } from '@/api/registers';
import { useReportContactsSetting } from '@/api/reports';

export interface PickedContact { id: string; label: string }

/**
 * Saved company contacts for a report notice (Report Center step 7, contract 0.15.8404, file options 0.15.8405). Pick a company, then tick its contacts that have an email address (up to 20 in all).
 * It is usable only while the switch in Settings > Data > Reports is ON; while OFF it shows why and offers nothing. The mail is a notice with no figures.
 */
export function CompanyContactsPicker({ picked, onChange, testid, onParty, presetParty }: { picked: PickedContact[]; onChange: (p: PickedContact[]) => void; testid: string; onParty?: (partyId: string) => void; presetParty?: string }) {
  const { t } = useTranslation();
  const sw = useReportContactsSetting();
  const companies = useContractorCompanies(sw.data?.enabled === true);
  const [party, setParty] = useState(presetParty ?? '');
  const contacts = useCompanyContacts(party);
  if (!sw.data) return null;
  if (!sw.data.enabled) return <p className="text-sm text-mute" data-testid={`${testid}-contacts-off`}>{t('reportCenter.contacts_off')}</p>;
  const companyName = companies.data?.find((c) => c.id === party)?.name ?? '';
  const usable = (contacts.data ?? []).filter((c) => c.is_active && c.email);
  const toggle = (id: string, name: string) => onChange(picked.some((p) => p.id === id) ? picked.filter((p) => p.id !== id) : picked.length < 20 ? [...picked, { id, label: `${companyName}: ${name}` }] : picked);
  return (
    <fieldset className="space-y-2" data-testid={`${testid}-contacts`}>
      <legend className="text-sm font-semibold">{t('reportCenter.contacts_title')}</legend>
      <p className="text-xs text-mute">{t('reportCenter.contacts_note')}</p>
      {presetParty ? <p className="text-sm font-semibold" data-testid={`${testid}-contacts-preset`}>{companyName}</p> : (
      <label className="block text-sm">{t('reportCenter.contacts_company')}
        <select className="input block w-full" data-testid={`${testid}-contacts-company`} value={party} onChange={(e) => { setParty(e.target.value); onParty?.(e.target.value); }}>
          <option value="" />
          {(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>)}
      {party && !usable.length && !contacts.isPending && <p className="text-sm text-mute" data-testid={`${testid}-contacts-none`}>{t('reportCenter.contacts_none')}</p>}
      {usable.map((c) => (
        <label key={c.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`${testid}-contact-${c.id}`} checked={picked.some((p) => p.id === c.id)} onChange={() => toggle(c.id, c.name)} />
          <span>{c.name}</span><span className="text-mute" dir="ltr">{c.email}</span>
        </label>))}
      {!!picked.length && (
        <ul className="flex flex-wrap gap-1 text-xs" data-testid={`${testid}-contacts-picked`}>
          {picked.map((p) => <li key={p.id} className="chip">{p.label}</li>)}
        </ul>
      )}
    </fieldset>
  );
}
