import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useMigrateSites, usePreviewMigration, useRevertMigration, useSiteMigrations, type WorkflowVersionSummary } from '@/api/workflowEditor';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { DataTable } from '@/components/DataTable';

/** Decisions 2026-11-13 (maximum flexibility): the structure of a draft (milestones, gates, their conditions), the migration of open sites and its revert. */

export function useStructureErr() {
  const { t } = useTranslation();
  return (e: unknown) => {
    if (e instanceof ApiError) {
      if (e.code === 'stale_preview') return t('wfe.err.stale_preview');
      const first = Object.values(fieldErrors(e))[0];
      if (first && t(`wfe.err.${first}`) !== `wfe.err.${first}`) return t(`wfe.err.${first}`);
    }
    return errText(e, t);
  };
}

/** Migrate the open sites that are on another version to this published one: preview first (what stays, moves, is added or retired), then confirm. */
export function MigrationDialog({ version, versions, phrase, onClose }: { version: number; versions: WorkflowVersionSummary[]; phrase: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const err = useStructureErr();
  const [from, setFrom] = useState('');
  const [typed, setTyped] = useState('');
  const [master, setMaster] = useState('');
  const preview = usePreviewMigration(version);
  const migrate = useMigrateSites(version);
  const selection = from ? { filter: { from_version: Number(from) } } : { filter: {} };
  const pv = preview.data;
  const n = pv?.sites.length ?? 0;
  return (
    <FormDialog inline open wide onClose={onClose} testid="wfe-migrate-dialog" title={t('wfe.migrate_title', { version })} busy={migrate.isPending} error={migrate.isError ? err(migrate.error) : preview.isError ? err(preview.error) : null}
      disabled={!pv || n === 0 || typed !== `v${version}` || (!!phrase && master !== phrase)} submitLabel={t('wfe.migrate')}
      onSubmit={(reason) => migrate.mutate({ preview_hash: pv!.preview_hash, selection, reason, ...(phrase ? { confirm_master_impact: master } : {}) }, { onSuccess: (r) => { toast(t('wfe.migrated', { count: r.sites_migrated })); onClose(); } })}>
      <p className="text-sm text-mute">{t('wfe.migrate_hint')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">{t('wfe.from_version')}
          <select className="input mt-1 font-normal" data-testid="wfe-mig-from" value={from} onChange={(e) => { setFrom(e.target.value); preview.reset(); }}>
            <option value="">{t('wfe.any_version')}</option>
            {versions.filter((x) => x.version !== version && x.status === 'published').map((x) => <option key={x.version} value={x.version}>v{x.version}</option>)}
          </select></label>
        <button type="button" className="btn" data-testid="wfe-mig-preview" disabled={preview.isPending} onClick={() => preview.mutate(selection)}>{t('wfe.preview')}</button>
      </div>
      {pv && (n === 0 ? <p data-testid="wfe-mig-empty" className="text-sm text-mute">{t('wfe.migrate_none')}</p> : (
        <DataTable
  testid="wfe-mig-table"
  headRowClass="text-mute"
  rows={pv.sites}
  rowKey={(s) => s.site_id}
  rowTestId={(s) => `wfe-mig-site-${s.site_code}`}
  thClass="text-start"
  tdClass=""
  cols={[
    { id: 'c0', head: t('wfe.site'), td: 'mono', cell: (s) => s.site_code },
    { id: 'c1', head: <>v</>, cell: (s) => s.from_version },
    { id: 'c2', head: t('wfe.kept'), cell: (s) => s.tasks_kept?.length ?? 0 },
    { id: 'c3', head: t('wfe.moved'), cell: (s) => s.tasks_moved?.length ?? 0 },
    { id: 'c4', head: t('wfe.added'), cell: (s) => s.tasks_added?.length ?? 0 },
    { id: 'c5', head: t('wfe.retired'), cell: (s) => s.tasks_retired?.length ?? 0 },
  ]}
/>
      ))}
      <label className="block text-sm font-semibold">{t('wfe.type_to_confirm', { text: `v${version}` })}<input className="input mt-1 font-normal" dir="ltr" data-testid="wfe-mig-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
      {phrase && <label className="block text-sm font-semibold">{t('wfe.type_to_confirm', { text: phrase })}<input className="input mt-1 font-normal" dir="ltr" value={master} onChange={(e) => setMaster(e.target.value)} /></label>}
    </FormDialog>
  );
}

/** The log of site migrations with the revert of each one that still can be reverted. */
export function MigrationLog() {
  const { t } = useTranslation();
  const toast = useToast();
  const err = useStructureErr();
  const q = useSiteMigrations(true);
  const revert = useRevertMigration();
  const [target, setTarget] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  if (q.isError || items.length === 0) return null;
  return (
    <section className="space-y-2 border-t border-line pt-3" data-testid="wfe-migrations">
      <h3 className="font-bold">{t('wfe.migration_log')}</h3>
      <DataTable
  headRowClass="text-mute"
  rows={items}
  rowKey={(m) => m.id}
  rowTestId={(m) => `wfe-migration-${m.id}`}
  thClass=""
  tdClass=""
  cols={[
    { id: 'c0', head: t('wfe.site'), th: 'text-start', td: 'mono', cell: (m) => m.site_code },
    { id: 'c1', head: t('wfe.from_version'), th: 'text-start', cell: (m) => <>v{m.from_version}</> },
    { id: 'c2', head: t('wfe.to_version'), th: 'text-start', cell: (m) => <>v{m.to_version}</> },
    { id: 'c3', head: t('common.reason'), th: 'text-start', cell: (m) => m.reason },
    { id: 'c4', head: null, cell: (m) => m.reverted_at ? t('wfe.reverted') : m.revertible && <button className="btn" data-testid={`wfe-revert-${m.id}`} onClick={() => { revert.reset(); setTarget(m.id); }}>{t('wfe.revert')}</button> },
  ]}
/>
      {target && <FormDialog inline open onClose={() => setTarget(null)} testid="wfe-revert-dialog" title={t('wfe.revert')} busy={revert.isPending} error={revert.isError ? err(revert.error) : null}
        onSubmit={(reason) => revert.mutate({ id: target, reason }, { onSuccess: () => { toast(t('wfe.reverted')); setTarget(null); } })}>
        <p className="text-sm text-mute">{t('wfe.revert_hint')}</p>
      </FormDialog>}
    </section>
  );
}
