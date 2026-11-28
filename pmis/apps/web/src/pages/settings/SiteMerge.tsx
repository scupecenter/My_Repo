import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { lookupSiteCodes, useSiteMerge, useSiteMergePreview, type SiteMergeSite } from '@/api/siteMerge';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Data > Merge duplicate sites (extra item 6, migration 0821). Pick the Site ID that stays and the duplicate; the preview shows what moves, what stays on the hidden
 * duplicate and what makes the merge refuse (same site, another region, one row per site on both). The merge moves the records, hides the duplicate and audits the counts.
 * Nothing is deleted and the audit log is never rewritten. System Admin only.
 */
export function SiteMerge() {
  const { t } = useTranslation();
  const toast = useToast();
  const [codes, setCodes] = useState({ keep: '', duplicate: '' });
  const [sites, setSites] = useState<{ keep?: SiteMergeSite; duplicate?: SiteMergeSite } | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const preview = useSiteMergePreview(sites?.keep?.id ?? '', sites?.duplicate?.id ?? '');
  const merge = useSiteMerge();
  const find = async () => {
    setDone(null);
    const r = await lookupSiteCodes([codes.keep, codes.duplicate]);
    const by = (c: string) => r.found.find((s) => s.site_code.toUpperCase() === c.trim().toUpperCase());
    setMissing(r.not_found);
    setSites(r.not_found.length ? null : { keep: by(codes.keep), duplicate: by(codes.duplicate) });
  };
  const p = preview.data;
  const row = (x: { table: string; rows: number }) => <li key={x.table} className="mono text-xs">{x.table}: {x.rows}</li>;
  return (
    <section className="card space-y-3 p-4" data-testid="page-site-merge">
      <h2 className="font-bold">{t('siteMerge.title')}</h2>
      <p className="text-sm text-mute">{t('siteMerge.note')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">{t('siteMerge.keep')}<input className="input mt-1 font-normal" data-testid="sm-keep" value={codes.keep} onChange={(e) => setCodes({ ...codes, keep: e.target.value })} /></label>
        <label className="text-sm font-semibold">{t('siteMerge.duplicate')}<input className="input mt-1 font-normal" data-testid="sm-dup" value={codes.duplicate} onChange={(e) => setCodes({ ...codes, duplicate: e.target.value })} /></label>
        <button className="btn" data-testid="sm-find" disabled={!codes.keep.trim() || !codes.duplicate.trim()} onClick={() => { void find(); }}>{t('siteMerge.preview')}</button>
      </div>
      {missing.length > 0 && <p role="alert" className="text-xs text-lateInk" data-testid="sm-missing">{t('siteMerge.not_found', { ids: missing.join(', ') })}</p>}
      {sites && <QueryFallback queries={[preview]} testid="sm-loading" />}
      {p && (
        <div className="space-y-2" data-testid="sm-preview">
          <p className="text-sm">{p.keep?.site_code} {p.keep?.name} &larr; {p.duplicate?.site_code} {p.duplicate?.name}</p>
          {(p.moves ?? []).length > 0 && <div><h3 className="text-sm font-semibold">{t('siteMerge.moves')}</h3><ul>{(p.moves ?? []).map(row)}</ul></div>}
          {(p.stays ?? []).length > 0 && <div><h3 className="text-sm font-semibold">{t('siteMerge.stays')}</h3><ul>{(p.stays ?? []).map(row)}</ul></div>}
          {p.conflicts.map((c, i) => <p key={i} role="alert" className="text-xs text-lateInk" data-testid="sm-conflict">{t(`siteMerge.conflict.${c.code}`, { defaultValue: c.code })}{c.table ? ` (${c.table})` : ''}</p>)}
          <button className="btn btn-accent" data-testid="sm-merge" disabled={!p.ok} onClick={() => setOpen(true)}>{t('siteMerge.merge')}</button>
        </div>
      )}
      {done && <p className="text-sm text-okInk" role="status" data-testid="sm-done">{done}</p>}
      {open && sites?.keep && sites.duplicate && (
        <FormDialog open onClose={() => setOpen(false)} testid="sm-dialog" title={t('siteMerge.title')} busy={merge.isPending} error={merge.isError ? errText(merge.error, t) : null}
          onSubmit={(reason) => merge.mutate({ keep: sites.keep!.id, duplicate: sites.duplicate!.id, reason }, {
            onSuccess: (r) => { toast(t('settings.audited')); setOpen(false); setDone(t('siteMerge.done', { dup: r.duplicate.site_code, keep: r.keep.site_code })); setSites(null); },
          })} />
      )}
    </section>
  );
}
