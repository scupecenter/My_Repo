import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePartyTypeMap, useSavePartyTypeMap, type PartyTypeMapRow } from '@/api/companies';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useSettingsPageBar } from './SettingsShell';
import { fieldErrors } from '@/lib/fields';

/**
 * Settings > Contractors > Party type map (LS-5, 0.15.1092): which Company Type of the register list becomes which type of the
 * external party. The seven party types are engine codes and stay fixed; a new Company Type of the list gets its mapping here,
 * without a migration. A row is never removed: a mapping that should not apply is pointed at Other, the same fallback an
 * unmapped type gets (with the review alert).
 */
export function PartyTypeMap() {
  const q = usePartyTypeMap();
  if (!q.data) return <section className="card p-4" data-testid="page-party-type-map"><QueryFallback queries={[q]} testid="ptm-loading" /></section>;
  return <PartyTypeMapForm data={q.data} />;
}

function PartyTypeMapForm({ data }: { data: NonNullable<ReturnType<typeof usePartyTypeMap>['data']> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSavePartyTypeMap();
  const [rows, setRows] = useState<PartyTypeMapRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const list = rows ?? data.map;
  const can = data.can_edit;
  const errs = fieldErrors(save.error);
  const set = (source: string, party_type: string) => setRows(list.map((x) => (x.source === source ? { ...x, party_type } : x)));
  const body = (reason: string) => ({ version: data.version, body: { reason, map: list } });
  const label = (source: string) => data.company_types.find((c) => c.toLowerCase().replace(/[^a-z0-9]+/g, '') === source) ?? source;
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own Save button
  const inShell = useSettingsPageBar({ enabled: can, dirty: !!rows, saving: save.isPending, saveTestId: 'ptm-save', onSave: () => setOpen(true), onDiscard: () => setRows(null) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-party-type-map">
      <h2 className="font-bold">{t('partyTypeMap.title')}</h2>
      <p className="text-sm text-mute">{t('partyTypeMap.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start"><th className="text-start">{t('partyTypeMap.company_type')}</th><th className="text-start">{t('partyTypeMap.party_type')}</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.source} data-testid={`ptm-row-${x.source}`}>
                <td>{label(x.source)}</td>
                <td>
                  <select className="input" disabled={!can} data-testid={`ptm-type-${x.source}`} value={x.party_type} onChange={(e) => set(x.source, e.target.value)}>
                    {data.party_types.map((pt) => <option key={pt} value={pt}>{t(`partyTypeMap.types.${pt}`, { defaultValue: pt })}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid="ptm-version">{t('scopeMatch.version', { version: data.version })}</p>
      {(inShell && can) ? null : <button className="btn btn-accent" data-testid="ptm-save" disabled={!can || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={!!rows} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ptm-dialog" title={t('partyTypeMap.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
