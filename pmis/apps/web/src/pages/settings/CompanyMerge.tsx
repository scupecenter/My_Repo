import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompanyMerge, useCompanyMergePreview, type CompanyMergeParty } from '@/api/companyMerge';
import { useGlobalSearch } from '@/api/search';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Data > Merge duplicate companies (extra item 6, companies part, migration 1084). Pick the company that stays and the duplicate (the global search, contractors
 * group); the preview shows what moves, what stays on the hidden duplicate and what makes the merge refuse (same company, different types, a GECOL or HLC party). The merge
 * moves the rows, hides the duplicate and audits the counts. Nothing is deleted. System Admin only.
 */
function PartyPicker({ label, testid, party, onPick }: { label: string; testid: string; party?: CompanyMergeParty; onPick: (p: CompanyMergeParty | undefined) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const hits = useGlobalSearch(q);
  const companies = hits.data?.groups.find((g) => g.type === 'contractors')?.items ?? [];
  return (
    <div className="space-y-1">
      <label className="text-sm font-semibold">{label}
        <input className="input mt-1 font-normal" data-testid={testid} value={party ? party.name : q}
          onChange={(e) => { setQ(e.target.value); if (party) onPick(undefined); }} />
      </label>
      {!party && q.trim().length >= 2 && (
        <ul className="max-h-32 overflow-auto rounded border border-edge text-sm" data-testid={`${testid}-hits`}>
          {companies.map((h) => (
            <li key={h.id}><button type="button" className="block w-full px-2 py-1 text-start hover:bg-surface" data-testid={`${testid}-hit`}
              onClick={() => { onPick({ id: h.id, name: h.title, type: h.subtitle ?? '' }); setQ(''); }}>{h.title} <span className="text-mute">({h.subtitle})</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CompanyMerge() {
  const { t } = useTranslation();
  const toast = useToast();
  const [keep, setKeep] = useState<CompanyMergeParty | undefined>();
  const [duplicate, setDuplicate] = useState<CompanyMergeParty | undefined>();
  const [primary, setPrimary] = useState<'keep' | 'duplicate'>('keep');
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const list = [{ table: 'company_contacts' as const, key: 'primary' as const, choice: primary }];
  const preview = useCompanyMergePreview(keep?.id ?? '', duplicate?.id ?? '', list);
  const merge = useCompanyMerge();
  const p = preview.data;
  const row = (x: { table: string; rows: number }) => <li key={x.table} className="mono text-xs">{x.table}: {x.rows}</li>;
  return (
    <section className="card space-y-3 p-4" data-testid="page-company-merge">
      <h2 className="font-bold">{t('companyMerge.title')}</h2>
      <p className="text-sm text-mute">{t('companyMerge.note')}</p>
      <div className="flex flex-wrap items-start gap-4">
        <PartyPicker label={t('companyMerge.keep')} testid="cm-keep" party={keep} onPick={(x) => { setKeep(x); setDone(null); }} />
        <PartyPicker label={t('companyMerge.duplicate')} testid="cm-dup" party={duplicate} onPick={(x) => { setDuplicate(x); setDone(null); }} />
      </div>
      {keep && duplicate && <QueryFallback queries={[preview]} testid="cm-loading" />}
      {p && (
        <div className="space-y-2" data-testid="cm-preview">
          <p className="text-sm">{p.keep?.name} &larr; {p.duplicate?.name}</p>
          {(p.moves ?? []).length > 0 && <div><h3 className="text-sm font-semibold">{t('companyMerge.moves')}</h3><ul>{(p.moves ?? []).map(row)}</ul></div>}
          {(p.stays ?? []).length > 0 && <div><h3 className="text-sm font-semibold">{t('companyMerge.stays')}</h3><ul>{(p.stays ?? []).map(row)}</ul></div>}
          {(p.clashes ?? []).length > 0 && (
            <div data-testid="cm-clashes">
              <h3 className="text-sm font-semibold">{t('companyMerge.clashes')}</h3>
              <p className="text-xs text-mute">{t('companyMerge.clashes_note')}</p>
              <label className="flex items-center gap-2 text-xs">
                <span className="mono">{t('companyMerge.primary_contact')}</span>
                <select className="input" aria-label={t('companyMerge.method')} data-testid="cm-primary" value={primary}
                  onChange={(e) => setPrimary(e.target.value as 'keep' | 'duplicate')}>
                  <option value="keep">{t('companyMerge.m_keep')}</option>
                  <option value="duplicate">{t('companyMerge.m_duplicate')}</option>
                </select>
              </label>
            </div>
          )}
          {p.conflicts.map((c, i) => <p key={i} role="alert" className="text-xs text-lateInk" data-testid="cm-conflict">{t(`companyMerge.conflict.${c.code}`, { defaultValue: c.code })}</p>)}
          <button className="btn btn-accent" data-testid="cm-merge" disabled={!p.ok} onClick={() => setOpen(true)}>{t('companyMerge.merge')}</button>
        </div>
      )}
      {done && <p className="text-sm text-okInk" role="status" data-testid="cm-done">{done}</p>}
      {open && keep && duplicate && (
        <FormDialog open onClose={() => setOpen(false)} testid="cm-dialog" title={t('companyMerge.title')} busy={merge.isPending} error={merge.isError ? errText(merge.error, t) : null}
          onSubmit={(reason) => merge.mutate({ keep: keep.id, duplicate: duplicate.id, reason, resolutions: list }, {
            onSuccess: (r) => { toast(t('settings.audited')); setOpen(false); setDone(t('companyMerge.done', { dup: r.duplicate.name, keep: r.keep.name })); setKeep(undefined); setDuplicate(undefined); },
          })} />
      )}
    </section>
  );
}
