import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePartyTypeMap, useSavePartyTypeMap, type PartyTypeMapRow } from '@/api/companies';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors, fieldErrorId } from '@/lib/fields';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Contractors > Party type map (LS-5, 0.15.1092): which Company Type of the register list becomes which type of the
 * external party. The seven party types are engine codes and stay fixed; a new Company Type of the list gets its mapping here,
 * without a migration. A row is never removed: a mapping that should not apply is pointed at Other, the same fallback an
 * unmapped type gets (with the review alert).
 */
export function PartyTypeMap() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePartyTypeMap(), save = useSavePartyTypeMap();
  const [rows, setRows] = useState<PartyTypeMapRow[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-party-type-map"><QueryFallback queries={[q]} testid="ptm-loading" /></section>;
  const list = rows ?? q.data.map;
  const can = q.data.can_edit;
  const errs = fieldErrors(save.error);
  const set = (source: string, party_type: string) => setRows(list.map((x) => (x.source === source ? { ...x, party_type } : x)));
  const body = (reason: string) => ({ version: q.data.version, body: { reason, map: list } });
  const label = (source: string) => q.data.company_types.find((c) => c.toLowerCase().replace(/[^a-z0-9]+/g, '') === source) ?? source;
  return (
    <section className="card space-y-3 p-4" data-testid="page-party-type-map">
      <h2 className="font-bold">{t('partyTypeMap.title')}</h2>
      <p className="text-sm text-mute">{t('partyTypeMap.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('partyTypeMap.title')}</caption>
          <thead><tr className="text-start"><th className="text-start">{t('partyTypeMap.company_type')}</th><th className="text-start">{t('partyTypeMap.party_type')}</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.source} data-testid={`ptm-row-${x.source}`}>
                <td>{label(x.source)}</td>
                <td>
                  <Select className="input" disabled={!can} data-testid={`ptm-type-${x.source}`} value={x.party_type} onChange={(e) => set(x.source, e.target.value)}>
                    {q.data.party_types.map((pt) => <option key={pt} value={pt}>{t(`partyTypeMap.types.${pt}`, { defaultValue: pt })}</option>)}
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid="ptm-version">{t('scopeMatch.version', { version: q.data.version })}</p>
      <button className="btn btn-accent" data-testid="ptm-save" data-sui-save="" disabled={!can || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <button type="button" className="btn btn-accent" data-testid="ptm-save" disabled={!can || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!rows} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ptm-dialog" title={t('partyTypeMap.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
