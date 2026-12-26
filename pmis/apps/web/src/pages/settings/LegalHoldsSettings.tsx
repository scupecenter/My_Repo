import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useLegalHoldOps, useLegalHolds, type LegalHold, type LegalHoldStatus } from '@/api/legalHolds';
import { FormDialog, errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { Select } from '@/components/ui/Select';

const who = (u: LegalHold['placed_by']) => u?.display_name ?? u?.name ?? u?.email ?? '';

/**
 * Settings > Documents > Legal holds (item 19, contract 0.15.1370): the holds on files and sites, a form to place one (a site by its Site ID, or a file by its
 * file id) and Release. System Admin or an all-regions delegate of document_types edit, a reason on each change, audited by the server. While a hold is active
 * the file cannot be withdrawn or moved and a generated document of the site cannot be voided.
 */
export function LegalHoldsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [status, setStatus] = useState<LegalHoldStatus>('active');
  const list = useLegalHolds(status);
  const { place, release } = useLegalHoldOps();
  const [scope, setScope] = useState<'site' | 'file'>('site');
  const [target, setTarget] = useState('');
  const [placing, setPlacing] = useState(false);
  const [releasing, setReleasing] = useState<LegalHold | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  if (!list.data) return <QueryFallback queries={[list]} />;
  const value = target.trim();
  const valid = value.length >= 3;

  /** A site is entered by its Site ID (the code); the server holds the id. A file is entered by its file id. */
  const submitPlace = async (reason: string) => {
    setLookupError(null);
    let id = value;
    if (scope === 'site') {
      const r = await api.get<{ items: { id: string; site_code: string }[] }>('/sites', { query: { q: value, limit: 10 } });
      const hit = r.items.find((s) => s.site_code.toLowerCase() === value.toLowerCase());
      if (!hit) { setLookupError(t('lh.site_unknown')); return; }
      id = hit.id;
    }
    place.mutate({ scope, target_id: id, reason }, { onSuccess: () => { setPlacing(false); setTarget(''); toast(t('lh.placed')); } });
  };

  return (
    <div className="space-y-4" data-testid="settings-legal-holds">
      <div><h2 className="font-bold">{t('lh.title')}</h2><p className="text-sm text-mute">{t('lh.note')}</p></div>
      <fieldset className="card p-3" title={t('lh.place_hint')}>
        <legend className="px-1 font-semibold">{t('lh.place')}</legend>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-semibold">{t('lh.scope')}
            <Select className="input mt-1 block" data-testid="lh-scope" value={scope} title={t('lh.scope_hint')} onChange={(e) => { setScope(e.target.value as 'site' | 'file'); setTarget(''); }}>
              <option value="site">{t('lh.scope_site')}</option><option value="file">{t('lh.scope_file')}</option>
            </Select></label>
          <label className="text-sm font-semibold">{scope === 'site' ? t('lh.site_id') : t('lh.file_id')}
            <input className="input mt-1 block w-72" dir="ltr" data-testid="lh-target" value={target} title={scope === 'site' ? t('lh.site_hint') : t('lh.file_hint')} onChange={(e) => setTarget(e.target.value)} /></label>
          <button type="button" className="btn btn-primary" data-testid="lh-place" disabled={!valid} onClick={() => setPlacing(true)}>{t('lh.place_btn')}</button>
        </div>
      </fieldset>
      <div className="flex items-center gap-2 text-sm">
        <label className="font-semibold">{t('lh.show')}
          <Select className="input ms-2" data-testid="lh-status" value={status} onChange={(e) => setStatus(e.target.value as LegalHoldStatus)}>
            <option value="active">{t('lh.st_active')}</option><option value="released">{t('lh.st_released')}</option><option value="all">{t('lh.st_all')}</option>
          </Select></label>
      </div>
      {!list.data.length ? <p className="text-sm text-mute" data-testid="lh-empty">{t('lh.none')}</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="lh-table">
  <caption className="sr-only">{t('lh.title')}</caption>
          <thead><tr className="text-start text-mute"><th className="p-1 text-start">{t('lh.col_target')}</th><th className="p-1 text-start">{t('lh.col_reason')}</th><th className="p-1 text-start">{t('lh.col_placed')}</th><th className="p-1 text-start">{t('lh.col_status')}</th><th /></tr></thead>
          <tbody>
            {list.data.map((h) => (
              <tr key={h.id} className="border-t border-line align-top" data-testid={`lh-row-${h.id}`}>
                <td className="p-1">{h.scope === 'site' ? <><span className="mono">{h.site_code}</span> <span className="text-mute">({t('lh.scope_site')})</span></>
                  : <><span className="mono">{h.doc_code}</span> {h.file_name} <span className="text-mute">({t('lh.scope_file')})</span></>}</td>
                <td className="p-1">{h.reason}</td>
                <td className="p-1">{who(h.placed_by)}<br /><span className="text-xs text-mute">{fmtDateTime(h.placed_at, i18n.language)}</span></td>
                <td className="p-1">{h.status === 'active' ? t('lh.st_active') : <>{t('lh.st_released')}<br /><span className="text-xs text-mute">{who(h.released_by)} {fmtDateTime(h.released_at, i18n.language)}: {h.release_reason}</span></>}</td>
                <td className="p-1">{h.status === 'active' && <button type="button" className="btn" data-testid={`lh-release-${h.id}`} title={t('lh.release_hint')} onClick={() => setReleasing(h)}>{t('lh.release')}</button>}</td>
              </tr>))}
          </tbody></table></div>)}
      <FormDialog open={placing} onClose={() => setPlacing(false)} title={t('lh.place')} testid="lh-place-dialog" busy={place.isPending}
        error={lookupError ?? (place.isError ? errText(place.error, t) : null)} onSubmit={(reason) => { void submitPlace(reason); }}>
        <p className="text-sm">{scope === 'site' ? t('lh.confirm_site', { id: value }) : t('lh.confirm_file', { id: value })}</p>
      </FormDialog>
      <FormDialog open={!!releasing} onClose={() => setReleasing(null)} title={t('lh.release')} testid="lh-release-dialog" busy={release.isPending}
        error={release.isError ? errText(release.error, t) : null}
        onSubmit={(reason) => release.mutate({ id: releasing!.id, reason }, { onSuccess: () => { setReleasing(null); toast(t('lh.released')); } })}>
        <p className="text-sm">{t('lh.release_note')}</p>
      </FormDialog>
    </div>
  );
}
