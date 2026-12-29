import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useRecycleBinDocuments, useRecycleBinSites, useRecycleBinRemoved, useRestoreFile, useRecycleBin, useRestoreRecord, useSetRecycleRetention, type RecycleBinItem } from '@/api/recycleBin';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Registers > Recycle bin (contract 0.15.98, System Admin only). The register records that were voided and can still be restored inside the
 * retention window. A restore returns the record to a draft (it goes through the workflow again). Nothing is ever deleted; the retention only decides
 * how long the restore button is offered. Filters: register and a text search on the label, site and reason.
 */
export function RecycleBinScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useRecycleBin();
  const restore = useRestoreRecord();
  const setRet = useSetRecycleRetention();
  const [reg, setReg] = useState('');
  const [text, setText] = useState('');
  const [target, setTarget] = useState<RecycleBinItem | null>(null);
  const [editDays, setEditDays] = useState<string | null>(null);
  const d = q.data;
  if (!d) return <section className="card p-4" data-testid="page-recycle-bin"><QueryFallback queries={[q]} testid="rb-loading" /></section>;
  const ar = i18n.language.startsWith('ar');
  const regs = [...new Map(d.items.map((i) => [i.register_key, ar && i.register_name_ar ? i.register_name_ar : i.register_name_en])).entries()];
  const needle = text.trim().toLowerCase();
  const items = d.items.filter((i) => (!reg || i.register_key === reg) && (!needle || `${i.label} ${i.site_code ?? ''} ${i.void_reason ?? ''}`.toLowerCase().includes(needle)));
  return (
    <section className="card space-y-3 p-4" data-testid="page-recycle-bin">
      <h2 className="font-bold">{t('recycleBin.title')}</h2>
      <p className="text-sm text-mute">{t('recycleBin.note', { days: d.retention_days })}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1">{t('recycleBin.register')}
          <Select className="input" value={reg} onChange={(e) => setReg(e.target.value)} data-testid="rb-register"><option value="">{t('recycleBin.all')}</option>{regs.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select>
        </label>
        <input className="input" placeholder={t('recycleBin.search')} value={text} onChange={(e) => setText(e.target.value)} data-testid="rb-search" />
        <button type="button" className="btn ms-auto" onClick={() => setEditDays(String(d.retention_days))} data-testid="rb-edit-retention">{t('recycleBin.edit_retention')}</button>
      </div>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="rb-none">{t('recycleBin.none')}</p> : (
        <table className="w-full text-sm" data-testid="rb-table">
          <caption className="sr-only">{t('recycleBin.title')}</caption>
          <thead><tr className="text-mute"><th className="text-start">{t('recycleBin.record')}</th><th className="text-start">{t('recycleBin.voided')}</th><th className="text-start">{t('recycleBin.reason')}</th><th className="text-start">{t('recycleBin.until')}</th><th /></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} data-testid={`rb-row-${i.id}`}>
                <td>{i.label}</td>
                <td>{new Date(i.voided_at).toLocaleDateString()}{i.voided_by_name ? ` · ${i.voided_by_name}` : ''}</td>
                <td>{i.void_reason}</td>
                <td>{new Date(i.restorable_until).toLocaleDateString()}</td>
                <td className="text-end">
                  {i.blocked ? <span className="text-warn" data-testid={`rb-blocked-${i.id}`}>{t(`recycleBin.blocked_${i.blocked}`)}</span>
                    : <button type="button" className="btn" onClick={() => setTarget(i)} data-testid={`rb-restore-${i.id}`}>{t('recycleBin.restore')}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Documents />
      <MergedSites />
      <RecentlyRemoved />
      <p className="text-xs text-mute"><Link className="link" to="/audit">{t('recycleBin.audit_link')}</Link></p>
      <FormDialog open={!!target} onClose={() => setTarget(null)} title={t('recycleBin.restore_title', { label: target?.label ?? '' })} testid="rb-restore-dialog"
        busy={restore.isPending} error={restore.error ? errText(restore.error, t) : null} submitLabel={t('recycleBin.restore')}
        onSubmit={(reason) => target && restore.mutate({ id: target.id, version: target.version, reason }, { onSuccess: () => { toast(t('recycleBin.restored')); setTarget(null); } })}>
        <p className="text-sm">{t('recycleBin.restore_note')}</p>
      </FormDialog>
      <FormDialog open={editDays !== null} onClose={() => setEditDays(null)} title={t('recycleBin.edit_retention')} testid="rb-retention-dialog"
        busy={setRet.isPending} error={setRet.error ? errText(setRet.error, t) : null}
        onSubmit={(reason) => setRet.mutate({ version: d.version, retention_days: Number(editDays), reason }, { onSuccess: () => { toast(t('settings.audited')); setEditDays(null); } })}>
        <label className="flex items-center gap-2 text-sm">{t('recycleBin.days')}
          <input className="input w-24" type="number" min={30} max={730} value={editDays ?? ''} onChange={(e) => setEditDays(e.target.value)} data-testid="rb-days" />
        </label>
      </FormDialog>
    </section>
  );
}

/** The withdrawn document files inside the same retention window. Read only: a file is never deleted, and its restore comes with the owner's decision. */
function Documents() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useRecycleBinDocuments();
  const restore = useRestoreFile();
  const [target, setTarget] = useState<{ id: string; original_name: string } | null>(null);
  if (!q.data) return null;
  const ar = i18n.language.startsWith('ar');
  const items = q.data.items;
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="rb-documents">
      <h3 className="font-semibold" title={t('recycleBin.docs_hint')}>{t('recycleBin.docs_title')}</h3>
      <p className="text-xs text-mute">{t('recycleBin.docs_note', { days: q.data.retention_days })}</p>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="rb-docs-none">{t('recycleBin.docs_none')}</p> : (
        <table className="w-full text-sm" data-testid="rb-docs-table">
          <caption className="sr-only">{t('recycleBin.docs_title')}</caption>
          <thead><tr className="text-mute"><th className="text-start">{t('recycleBin.docs_file')}</th><th className="text-start">{t('recycleBin.docs_type')}</th><th className="text-start">{t('recycleBin.docs_site')}</th><th className="text-start">{t('recycleBin.docs_withdrawn')}</th><th className="text-start">{t('recycleBin.docs_until')}</th><th /></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} data-testid={`rb-doc-${i.id}`}>
                <td>{i.original_name} <span className="text-xs text-mute">v{i.version}</span></td>
                <td>{ar && i.doc_type_name_ar ? i.doc_type_name_ar : i.doc_type_name_en}</td>
                <td>{i.site_code ?? ''}</td>
                <td>{new Date(i.withdrawn_at).toLocaleDateString()}{i.withdrawn_by_name ? ` · ${i.withdrawn_by_name}` : ''}</td>
                <td>{new Date(i.restorable_until).toLocaleDateString()}</td>
                <td className="text-end"><button type="button" className="btn" onClick={() => setTarget(i)} data-testid={`rb-doc-restore-${i.id}`}>{t('recycleBin.restore')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <FormDialog open={!!target} onClose={() => setTarget(null)} title={t('recycleBin.docs_restore_title', { name: target?.original_name ?? '' })} testid="rb-doc-restore-dialog"
        busy={restore.isPending} error={restore.error ? errText(restore.error, t) : null} submitLabel={t('recycleBin.restore')}
        onSubmit={(reason) => target && restore.mutate({ id: target.id, reason }, { onSuccess: () => { toast(t('recycleBin.docs_restored')); setTarget(null); } })}>
        <p className="text-sm">{t('recycleBin.docs_restore_note')}</p>
      </FormDialog>
    </div>
  );
}

const REMOVED_LINK: Record<string, (ref: string) => string | null> = {
  user: (ref) => `/admin/users/${ref}`,
  saved_view: () => null,
  matrix_cell: () => '/admin/matrix',
  form_template: () => '/library/forms',
  register_field: () => null,
};

/** The recently removed index: users, matrix cells, form templates and register columns inside the retention window. Read only. */
function RecentlyRemoved() {
  const { t, i18n } = useTranslation();
  const q = useRecycleBinRemoved();
  if (!q.data) return null;
  const ar = i18n.language.startsWith('ar');
  const items = q.data.items;
  const kinds = ['user', 'saved_view', 'matrix_cell', 'form_template', 'register_field'];
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="rb-removed">
      <h3 className="font-semibold" title={t('recycleBin.removed_hint')}>{t('recycleBin.removed_title')}</h3>
      <p className="text-xs text-mute">{t('recycleBin.removed_note', { days: q.data.retention_days })}</p>
      <p className="text-sm" data-testid="rb-removed-counts">{kinds.map((k) => `${t(`recycleBin.removed_kind_${k}`)}: ${q.data.counts[k] ?? 0}`).join(' · ')}</p>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="rb-removed-none">{t('recycleBin.removed_none')}</p> : (
        <table className="w-full text-sm" data-testid="rb-removed-table">
          <thead><tr className="text-mute"><th className="text-start">{t('recycleBin.removed_what')}</th><th className="text-start">{t('recycleBin.removed_kind')}</th><th className="text-start">{t('recycleBin.removed_when')}</th><th className="text-start">{t('recycleBin.removed_reason')}</th></tr></thead>
          <tbody>
            {items.map((i) => {
              const to = REMOVED_LINK[i.kind]?.(i.ref) ?? null;
              const name = ar && i.name_ar ? i.name_ar : i.name;
              return (
                <tr key={`${i.kind}-${i.ref}-${i.removed_at}`} data-testid={`rb-removed-${i.kind}-${i.ref}`}>
                  <td>{to ? <Link className="link" to={to}>{name}</Link> : name}</td>
                  <td>{t(`recycleBin.removed_kind_${i.kind}`)}</td>
                  <td>{new Date(i.removed_at).toLocaleDateString()}{i.removed_by_name ? ` · ${i.removed_by_name}` : ''}</td>
                  <td>{i.reason ?? ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** The sites hidden by a merge (question A, option 2): read only, with a link to the site that was kept. A merge re-points the data, so it is not undone from here. */
function MergedSites() {
  const { t, i18n } = useTranslation();
  const q = useRecycleBinSites();
  if (!q.data) return null;
  const ar = i18n.language.startsWith('ar');
  const items = q.data.items;
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="rb-sites">
      <h3 className="font-semibold" title={t('recycleBin.sites_hint')}>{t('recycleBin.sites_title')}</h3>
      <p className="text-xs text-mute">{t('recycleBin.sites_note', { days: q.data.retention_days })}</p>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="rb-sites-none">{t('recycleBin.sites_none')}</p> : (
        <table className="w-full text-sm" data-testid="rb-sites-table">
          <caption className="sr-only">{t('recycleBin.sites_title')}</caption>
          <thead><tr className="text-mute"><th className="text-start">{t('recycleBin.sites_merged')}</th><th className="text-start">{t('recycleBin.sites_kept')}</th><th className="text-start">{t('recycleBin.sites_when')}</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} data-testid={`rb-site-${i.id}`}>
                <td><span className="mono">{i.site_code}</span> {ar && i.name_ar ? i.name_ar : i.name}</td>
                <td><Link className="link mono" to={`/sites/${i.kept_site_id}`} data-testid={`rb-site-kept-${i.id}`}>{i.kept_site_code}</Link> {ar && i.kept_name_ar ? i.kept_name_ar : i.kept_name}</td>
                <td>{new Date(i.merged_at).toLocaleDateString()}{i.merged_by_name ? ` · ${i.merged_by_name}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
