import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePartyTypeMap, useSavePartyTypeMap, type PartyTypeMapRow } from '@/api/companies';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { StandardTable } from '@/components/StandardTable';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors } from '@/lib/fields';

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
        <StandardTable<PartyTypeMapRow> screen="party-type-map" testid="ptm-table" ariaLabel={t('partyTypeMap.title')} search={false} export={false} exportName="party-type-map" noun="items"
          cols={[
            { id: 'company_type', label: t('partyTypeMap.company_type'), w: 260, pinned: true, text: (x) => label(x.source), cell: (x) => label(x.source) },
            { id: 'party_type', label: t('partyTypeMap.party_type'), w: 260, action: true, text: () => '', cell: (x) => (
              <select className="input" aria-label={t('partyTypeMap.party_type')} disabled={!can} data-testid={`ptm-type-${x.source}`} value={x.party_type} onChange={(e) => set(x.source, e.target.value)}>
                {q.data.party_types.map((pt) => <option key={pt} value={pt}>{t(`partyTypeMap.types.${pt}`, { defaultValue: pt })}</option>)}
              </select>
            ) },
          ]}
          rows={list} rowId={(x) => x.source} rowTestId={(x) => `ptm-row-${x.source}`} />
      </div>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid="ptm-version">{t('scopeMatch.version', { version: q.data.version })}</p>
      <button className="btn btn-accent" data-testid="ptm-save" disabled={!can || !rows} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!rows} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ptm-dialog" title={t('partyTypeMap.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setRows(null); } })} />
      )}
    </section>
  );
}
