import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useCreatePortfolio, useDeletePortfolio, usePortfolios } from '@/api/portfolios';
import type { PortfolioSummary, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { PeoplePicker } from '@/components/PeoplePicker';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/**
 * FT-02: the portfolios — named groupings of sites for leadership roll-up reporting.
 * Each row is a portfolio with its site count and its latest status update; the roll-up grid lives on the detail.
 */
export function Portfolios() {
  const { t } = useTranslation();
  const q = usePortfolios();
  const [creating, setCreating] = useState(false);
  const del = useDeletePortfolio();
  if (q.isLoading) return <LoadingSkeleton testid="portfolios-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="portfolios-error" />;
  const items = q.data.items;
  const canCreate = items.some((p) => p.can_edit);
  return (
    <div className="space-y-4">
      <PageHeader title={t('portfolios.title')} subtitle={t('portfolios.subtitle')} />
      {canCreate && <div><button type="button" className="btn" data-testid="portfolios-new" onClick={() => setCreating(true)}>{t('portfolios.new')}</button></div>}
      {!items.length ? <EmptyState testid="portfolios-empty" title={t('portfolios.empty')} /> : (
        <StandardTable<PortfolioSummary>
          screen="portfolios" testid="portfolios-table" exportName="portfolios"
          rows={items} rowId={(p) => p.id} rowTestId={(p) => `portfolio-row-${p.id}`}
          cols={[
            { id: 'name', label: t('portfolios.name'), w: 280, pinned: true, multi: true,
              cell: (p) => <><Link to={`/portfolios/${p.id}`} className="font-semibold underline">{p.name}</Link>{p.description && <div className="text-xs text-mute">{p.description}</div>}</>,
              text: (p) => `${p.name} ${p.description ?? ''}` },
            { id: 'owner', label: t('portfolios.owner'), w: 220,
              cell: (p) => <>{p.owner.display_name} <span className="mono text-xs text-mute">({p.owner.employee_id})</span></>,
              text: (p) => `${p.owner.display_name} ${p.owner.employee_id ?? ''}` },
            { id: 'sites', label: t('portfolios.sites'), w: 100,
              cell: (p) => <span className="mono">{p.site_count}</span>, text: (p) => String(p.site_count) },
            { id: 'latest_status', label: t('portfolios.latest_status'), w: 160,
              cell: (p) => p.latest_status ? <span className="chip bg-card2">{t(`portfolios.health_${p.latest_status.health}`)}</span> : '—',
              text: (p) => p.latest_status ? t(`portfolios.health_${p.latest_status.health}`) : '' },
            { id: 'actions', label: '', w: 120, action: true,
              cell: (p) => p.can_edit ? <button type="button" className="btn px-2 py-1 text-xs" data-testid={`portfolio-delete-${p.id}`} disabled={del.isPending} onClick={() => del.mutate(p.id)}>{t('portfolios.delete')}</button> : null,
              text: () => '' },
          ] as StdCol<PortfolioSummary>[]}
        />
      )}
      {creating && <CreatePortfolioDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreatePortfolioDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [owner, setOwner] = useState<UserPickerItem[]>([]);
  const create = useCreatePortfolio();
  useEffect(() => { if (create.isSuccess) onClose(); }, [create.isSuccess, onClose]);
  return (
    <FormDialog open testid="portfolio-create" title={t('portfolios.new')} submitLabel={t('portfolios.create')} withReason={false}
      disabled={!name.trim() || owner.length !== 1} busy={create.isPending} error={create.isError ? errText(create.error, t) : null} onClose={onClose}
      onSubmit={() => create.mutate({ name: name.trim(), description: description.trim() || undefined, owner_id: owner[0]!.id })}>
      <label className="block text-sm font-semibold">{t('portfolios.name')}<input className="input mt-1 font-normal" data-testid="portfolio-create-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('portfolios.description')}<textarea className="input mt-1 min-h-20 font-normal" data-testid="portfolio-create-description" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <div><span className="text-sm font-semibold">{t('portfolios.owner')}</span><PeoplePicker id="portfolio-create-owner" single value={owner} onChange={setOwner} /></div>
    </FormDialog>
  );
}
